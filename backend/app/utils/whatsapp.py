"""WhatsApp delivery for order notifications (store owner + customers).

Providers
---------
Business API (customers and admin), first configured wins:
  1. Meta WhatsApp Cloud API  WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID
  2. Twilio WhatsApp          TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_WHATSAPP_FROM

Admin-only, free (no business account needed):
  3. CallMeBot                CALLMEBOT_APIKEY  (one key per admin number, see below)
     The store owner sends "I allow callmebot to send me messages" to the
     CallMeBot number once and receives an API key for their own WhatsApp.
     If several admin numbers are set, give keys in the same order,
     comma-separated: CALLMEBOT_APIKEY=key1,key2

Templates
---------
WhatsApp only delivers free-form business messages inside the 24-hour window
after the recipient last messaged you. Order alerts are business-initiated, so
in production they must use approved *Utility* templates:

  Meta:   WHATSAPP_USE_TEMPLATES=1 and create these templates (language
          WHATSAPP_TEMPLATE_LANG, default en). Names can be overridden with
          WHATSAPP_TEMPLATE_<KEY>, e.g. WHATSAPP_TEMPLATE_ORDER_UPDATE=my_name.
  Twilio: TWILIO_CONTENT_SID_<KEY> = the approved Content SID for each key.

  key              default name       body variables
  ORDER_PLACED     order_placed       {{1}} name  {{2}} order no.  {{3}} total  {{4}} link
  ORDER_UPDATE     order_update       {{1}} name  {{2}} order no.  {{3}} status  {{4}} details  {{5}} link
  ADMIN_NEW_ORDER  admin_new_order    {{1}} order no.  {{2}} customer  {{3}} phone  {{4}} items  {{5}} total  {{6}} payment
  ADMIN_ALERT      admin_alert        {{1}} message

With no provider configured, messages are printed to stdout ('dev') so local
flows stay testable; nothing is delivered.
"""
import os
import re

TEMPLATES = {
    'ORDER_PLACED': 'order_placed',
    'ORDER_UPDATE': 'order_update',
    'ADMIN_NEW_ORDER': 'admin_new_order',
    'ADMIN_ALERT': 'admin_alert',
}


class WhatsAppError(Exception):
    pass


# Store-owner number(s) that receive order alerts (ORDER_ALERT_PHONE, comma-separated).
DEFAULT_ALERT_PHONE = '+919600650612'


def get_alert_phones():
    value = os.environ.get('ORDER_ALERT_PHONE')
    if value is None:
        value = DEFAULT_ALERT_PHONE
    return [p for p in (normalise_phone(v) for v in value.split(',')) if p]


def get_alert_phone():
    phones = get_alert_phones()
    return phones[0] if phones else None


def normalise_phone(number):
    """Return +<E.164> for WhatsApp. Bare 10-digit Indian mobiles get +91."""
    if not number:
        return None
    raw = str(number).replace('whatsapp:', '').strip()
    digits = re.sub(r'\D', '', raw)
    if not digits:
        return None
    if raw.startswith('+'):
        return '+' + digits
    if len(digits) == 10 and digits[0] in '6789':
        return '+91' + digits
    if len(digits) == 11 and digits.startswith('0'):
        return '+91' + digits[1:]
    if len(digits) == 12 and digits.startswith('91'):
        return '+' + digits
    return '+' + digits


def business_provider():
    if os.environ.get('WHATSAPP_TOKEN') and os.environ.get('WHATSAPP_PHONE_NUMBER_ID'):
        return 'meta'
    if (os.environ.get('TWILIO_ACCOUNT_SID') and os.environ.get('TWILIO_AUTH_TOKEN')
            and os.environ.get('TWILIO_WHATSAPP_FROM')):
        return 'twilio'
    return None


def callmebot_keys():
    return [k.strip() for k in (os.environ.get('CALLMEBOT_APIKEY') or '').split(',') if k.strip()]


def status():
    """What is configured (booleans and names only, never secrets)."""
    return {
        'business_provider': business_provider(),
        'templates': bool(os.environ.get('WHATSAPP_USE_TEMPLATES')) if business_provider() == 'meta'
                     else any(os.environ.get(f'TWILIO_CONTENT_SID_{k}') for k in TEMPLATES),
        'callmebot': bool(callmebot_keys()),
        'admin_numbers': [p[:-4].replace(p[3:-4], '•' * len(p[3:-4])) + p[-4:] for p in get_alert_phones()],
    }


def _param(value, limit=900):
    """Template variables may not contain newlines, tabs or 4+ spaces."""
    text = re.sub(r'\s+', ' ', str(value if value not in (None, '') else '-')).strip()
    return text[:limit] or '-'


def _dev_print(to_phone, body):
    import sys
    text = f'\n[WhatsApp:dev] To: {to_phone}\n[WhatsApp:dev] {body}\n'
    enc = getattr(sys.stdout, 'encoding', None) or 'utf-8'
    sys.stdout.write(text.encode(enc, errors='replace').decode(enc))
    sys.stdout.flush()


def _send_meta(to_phone, body, key=None, params=None):
    import requests
    to = to_phone.lstrip('+')
    if key and params is not None and os.environ.get('WHATSAPP_USE_TEMPLATES'):
        payload = {
            'messaging_product': 'whatsapp', 'to': to, 'type': 'template',
            'template': {
                'name': os.environ.get(f'WHATSAPP_TEMPLATE_{key}') or TEMPLATES[key],
                'language': {'code': os.environ.get('WHATSAPP_TEMPLATE_LANG', 'en')},
                'components': [{'type': 'body',
                                'parameters': [{'type': 'text', 'text': _param(p)} for p in params]}],
            },
        }
    else:
        payload = {'messaging_product': 'whatsapp', 'to': to, 'type': 'text',
                   'text': {'body': body[:4000], 'preview_url': True}}
    r = requests.post(
        f'https://graph.facebook.com/v21.0/{os.environ["WHATSAPP_PHONE_NUMBER_ID"]}/messages',
        json=payload, timeout=10,
        headers={'Authorization': f'Bearer {os.environ["WHATSAPP_TOKEN"]}'})
    if r.status_code >= 400:
        raise WhatsAppError(f'Meta WhatsApp API {r.status_code}: {r.text[:200]}')
    return 'meta-template' if payload['type'] == 'template' else 'meta'


def _send_twilio(to_phone, body, key=None, params=None):
    import json
    from twilio.rest import Client
    client = Client(os.environ['TWILIO_ACCOUNT_SID'], os.environ['TWILIO_AUTH_TOKEN'])
    sender = os.environ['TWILIO_WHATSAPP_FROM']
    sender = sender if sender.startswith('whatsapp:') else f'whatsapp:{sender}'
    sid = os.environ.get(f'TWILIO_CONTENT_SID_{key}') if key else None
    if sid and params is not None:
        msg = client.messages.create(
            from_=sender, to=f'whatsapp:{to_phone}', content_sid=sid,
            content_variables=json.dumps({str(i + 1): _param(p) for i, p in enumerate(params)}))
    else:
        msg = client.messages.create(from_=sender, to=f'whatsapp:{to_phone}', body=body[:1600])
    if getattr(msg, 'error_code', None):
        raise WhatsAppError(f'Twilio error {msg.error_code}: {getattr(msg, "error_message", "")}')
    return 'twilio-template' if sid else 'twilio'


def _send_callmebot(to_phone, body, apikey):
    import requests
    r = requests.get('https://api.callmebot.com/whatsapp.php', timeout=10,
                     params={'phone': to_phone, 'text': body[:1500], 'apikey': apikey})
    if r.status_code >= 400 or 'APIKey is invalid' in r.text or 'ERROR' in r.text[:200].upper():
        raise WhatsAppError(f'CallMeBot {r.status_code}: {re.sub("<[^>]+>", " ", r.text)[:160].strip()}')
    return 'callmebot'


def send_whatsapp(to_phone, body, key=None, params=None):
    """Send to one customer number via the business provider. Raises WhatsAppError."""
    to = normalise_phone(to_phone)
    if not to:
        raise WhatsAppError('No valid phone number.')
    provider = business_provider()
    try:
        if provider == 'meta':
            return _send_meta(to, body, key, params)
        if provider == 'twilio':
            return _send_twilio(to, body, key, params)
    except WhatsAppError:
        raise
    except Exception as exc:
        raise WhatsAppError(f'WhatsApp delivery failed: {exc}') from exc
    _dev_print(to, body)
    return 'dev'


def send_admin(body, key='ADMIN_ALERT', params=None, short=None):
    """Send to every admin number. CallMeBot (free) first when set up, else the business API.

    CallMeBot is a third-party relay with no data agreement, so it gets only
    ``short`` (order number, total, link) when given, never customer details.

    Returns a list of '<number-suffix>: outcome' strings; never raises.
    """
    outcomes = []
    keys = callmebot_keys()
    for i, phone in enumerate(get_alert_phones()):
        try:
            if keys:
                outcome = _send_callmebot(phone, short or body, keys[min(i, len(keys) - 1)])
            else:
                outcome = send_whatsapp(phone, body, key, params if params is not None else [body])
        except Exception as exc:
            outcome = f'failed: {exc}'
        outcomes.append(f'…{phone[-4:]}: {outcome}')
    return outcomes


def send_customer(phone, body, key, params):
    """Send to a customer; never raises. Returns the outcome string."""
    if not phone:
        return 'skipped: no phone'
    try:
        return send_whatsapp(phone, body, key, params)
    except Exception as exc:
        return f'failed: {exc}'
