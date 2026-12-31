import { Link, useLocation } from 'react-router-dom'
import { BRAND } from '../config/brand'
import StoreAddress from '../components/layout/StoreAddress'

const UPDATED = '31 December 2026'

type Section = { heading: string; body: React.ReactNode }
type Policy = { title: string; intro: React.ReactNode; sections: Section[] }

const contact = (
  <>
    {BRAND.name}, <StoreAddress />. Email{' '}
    <a href={`mailto:${BRAND.email}`} className="underline">{BRAND.email}</a>, phone / WhatsApp{' '}
    <a href={`tel:+91${BRAND.phone}`} className="underline">+91 {BRAND.phone}</a>.
  </>
)

const POLICIES: Record<string, Policy> = {
  privacy: {
    title: 'Privacy Policy',
    intro: <>This policy explains what personal information {BRAND.name} collects when you use this website, why we collect it, and how we protect it.</>,
    sections: [
      { heading: 'Information we collect', body: (
        <ul className="list-disc pl-5 space-y-1">
          <li><b>Account details:</b> your name, email address and/or mobile number. If you continue with Google, we receive your name, email address and profile photo from Google.</li>
          <li><b>Order details:</b> delivery address, phone number, optional company name and GST number, special instructions, the products, sizes and colours you order, and your order history.</li>
          <li><b>Your designs:</b> artwork and text you upload or create in the Design Studio, and preview images of your customised garments.</li>
          <li><b>Payment information:</b> card and bank details are entered directly with our payment gateway (Razorpay); we do not see or store them. If you pay by UPI, we keep the UPI transaction reference (UTR) you give us so we can match your payment. We keep only payment references and status.</li>
          <li><b>Messages:</b> anything you send us through the contact form, email or WhatsApp.</li>
        </ul>) },
      { heading: 'How we use it', body: (
        <ul className="list-disc pl-5 space-y-1">
          <li>To create and secure your account, including sending one-time verification codes by email or SMS.</li>
          <li>To print, pack, ship and track your order, and to contact you about it (including design review questions).</li>
          <li>To send order confirmations, payment receipts and status updates by email and, where available, WhatsApp.</li>
          <li>To comply with tax, accounting and legal obligations.</li>
        </ul>) },
      { heading: 'Who we share it with', body: (
        <>We never sell your information. We share only what is needed with service providers who run parts of this website for us: website hosting (Vercel), database hosting (Supabase), email delivery (Resend), payment processing (Razorpay), Google (only if you choose to sign in with Google), our SMS provider (your mobile number, to send sign-in codes), our WhatsApp messaging provider (your name, mobile number and order details, to send order updates), and courier partners who deliver your order (your name, phone and address only). We may disclose information if required by law.</>) },
      { heading: 'Where your data is stored', body: (
        <>Our website and database run on servers in Japan (Tokyo region) operated by Vercel and Supabase, so your information is stored and processed outside India. These providers process it only on our behalf, under their data protection terms.</>) },
      { heading: 'Cookies and storage', body: (
        <>We do not use advertising or analytics trackers or cookies. Your browser stores your login session, basic account details and your cart coupon on your device so the site works; you can clear them by signing out or clearing your browser data. Website fonts are loaded from Google Fonts and some design images from Unsplash, which receive your device's IP address when the page loads.</>) },
      { heading: 'How we protect it', body: (
        <>Passwords and verification codes are stored only as one-way hashes, all traffic uses HTTPS, and access to order data is limited to your account and the store administrator.</>) },
      { heading: 'How long we keep it', body: (
        <ul className="list-disc pl-5 space-y-1">
          <li>Your account details: until you delete your account.</li>
          <li>Orders, invoices and the artwork printed on them: 8 years, as tax law requires. They stay after you delete your account, without your profile.</li>
          <li>Items left in your cart: 90 days after you last change them.</li>
          <li>Notifications: 1 year. Contact form messages: 2 years.</li>
          <li>Sign-in codes and password reset links: removed 30 days after they expire.</li>
        </ul>) },
      { heading: 'Children', body: (
        <>We sell kids' sizes, but accounts and orders are for adults (18 or over). A parent or guardian should place orders for children. We do not knowingly collect personal data from children.</>) },
      { heading: 'Your choices and rights', body: (
        <>You can view and update your details from your account. Under <b>My Account → Privacy &amp; Data</b> you can download a copy of your data and delete your account yourself, once your orders are delivered or cancelled. You can also email us for a copy, a correction or deletion; we will respond within a reasonable time, subject to records we must keep by law (for example, invoices). We process personal data in line with India's Digital Personal Data Protection Act, 2023.</>) },
      { heading: 'Privacy complaints (Grievance Officer)', body: (
        <>For any concern about your personal data, write to our Grievance Officer at <a href="mailto:printheavenstudio@gmail.com" className="underline">printheavenstudio@gmail.com</a> with the subject "Privacy". We reply within 2 working days and aim to resolve every complaint within 30 days. If you are not satisfied with our answer, you can complain to the Data Protection Board of India.</>) },
      { heading: 'If a data breach happens', body: (
        <>If your personal data is ever exposed, we will tell you and the Data Protection Board of India without delay, explain what happened and what we are doing about it, and tell you what you can do to protect yourself.</>) },
      { heading: 'Contact', body: contact },
    ],
  },
  terms: {
    title: 'Terms & Conditions',
    intro: <>By using this website or placing an order with {BRAND.name}, you agree to these terms.</>,
    sections: [
      { heading: 'Your account', body: <>You must give accurate details and keep your password private. You are responsible for orders placed from your account. We may suspend accounts that misuse the website.</> },
      { heading: 'Your designs', body: (
        <ul className="list-disc pl-5 space-y-1">
          <li>You confirm that you own, or have permission to use, any artwork, logos, text or images you upload.</li>
          <li>We may refuse to print designs that infringe trademarks or copyright, or that are offensive, hateful or illegal. If we refuse a paid order for this reason, we refund it in full.</li>
          <li>You keep ownership of your designs. You allow us to use them only to produce and deliver your order.</li>
          <li>Our team reviews every design before printing. If artwork is low resolution or unsuitable for print, we will contact you or mark the design as needing changes.</li>
        </ul>) },
      { heading: 'Products and colours', body: <>Printed colours can differ slightly from what you see on screen, and the design preview is a guide to placement and size, not an exact photograph. Garment measurements may vary slightly by batch.</> },
      { heading: 'Prices and payment', body: <>All prices are in Indian Rupees. The full price, including printing charges, courier charges, any GST and discounts, is shown before you pay. We may correct obvious pricing errors before an order is confirmed. An order is confirmed once payment is received (or, where online payment is unavailable, once we have collected payment as agreed with you).</> },
      { heading: 'Cancellations, returns and delivery', body: <>Please see our <Link to="/cancellation-policy" className="underline">Cancellation &amp; Refund Policy</Link> and <Link to="/shipping" className="underline">Shipping Policy</Link>.</> },
      { heading: 'Liability', body: <>Our responsibility for any order is limited to reprinting the item or refunding the amount you paid for it.</> },
      { heading: 'Governing law', body: <>These terms are governed by the laws of India. Disputes are subject to the courts of Chennai, Tamil Nadu.</> },
      { heading: 'Contact', body: contact },
    ],
  },
  cancellation: {
    title: 'Cancellation & Refund Policy',
    intro: <>Every {BRAND.name} item is printed to order with your design, so cancellations and returns work differently from ready-made products.</>,
    sections: [
      { heading: 'Cancelling an order', body: (
        <ul className="list-disc pl-5 space-y-1">
          <li>You can cancel free of charge <b>before production starts</b>, while the order is New, Confirmed, in Design Review, or marked Design Rejected.</li>
          <li>Unpaid orders can be cancelled from the order page in your account. For paid orders, contact us and we will cancel and refund them.</li>
          <li>Once printing has started, the order cannot be cancelled because the garments are already personalised.</li>
        </ul>) },
      { heading: 'Returns', body: <>Custom-printed products cannot be returned or exchanged for change of mind or for a size you selected. Please check the Size guide (next to the size picker on each product page and in the Design Studio) and your design carefully before ordering.</> },
      { heading: 'Damaged, defective or wrong items', body: (
        <>If your order arrives damaged or misprinted, or you received the wrong item, tell us within <b>48 hours of delivery</b> with your order number and clear photos (an unboxing video helps). After checking, we will reprint and replace the affected items free of charge, or refund them if a reprint is not possible.</>) },
      { heading: 'Refunds', body: <>Approved refunds go back to your original payment method. Once we approve the refund, your bank or payment provider usually takes <b>5–7 business days</b> to show it. You can see the payment status on your order page.</> },
      { heading: 'Contact', body: contact },
    ],
  },
  shipping: {
    title: 'Shipping Policy',
    intro: <>We ship across India through trusted courier partners.</>,
    sections: [
      { heading: 'Production time', body: <>Our team reviews your design first, usually within 24 hours. Printing, quality check and packing then take about <b>3–5 business days</b> after the design is approved. Large or bulk orders may take longer; we will tell you if so.</> },
      { heading: 'Delivery time', body: <>After dispatch, delivery usually takes <b>5–7 business days</b>, depending on your location. Remote areas may take longer.</> },
      { heading: 'Courier charges', body: <>Courier charges are shown in your cart and at checkout before you pay.</> },
      { heading: 'Tracking', body: <>When your order ships you will get the courier name and tracking number. You can follow your order on its page in <Link to="/orders" className="underline">My Orders</Link>, or on our <Link to="/track-order" className="underline">Track Order</Link> page using your order number and email.</> },
      { heading: 'Address and delivery attempts', body: <>Please make sure your address, pincode and phone number are correct. If a parcel is returned because of an incorrect address or repeated failed delivery attempts, re-shipping may be charged.</> },
      { heading: 'Contact', body: contact },
    ],
  },
}

const BY_PATH: Record<string, string> = {
  '/privacy-policy': 'privacy', '/privacy': 'privacy',
  '/terms': 'terms', '/terms-and-conditions': 'terms',
  '/cancellation-policy': 'cancellation', '/refund-policy': 'cancellation',
  '/shipping': 'shipping', '/shipping-policy': 'shipping',
}

export default function PolicyPage() {
  const { pathname } = useLocation()
  const policy = POLICIES[BY_PATH[pathname] || 'terms']
  return (
    <div className="min-h-screen bg-white">
      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-3xl sm:text-4xl font-black text-zinc-900 mb-2">{policy.title}</h1>
        <p className="text-sm text-zinc-400 mb-6">Last updated: {UPDATED}</p>
        <p className="text-zinc-700 leading-relaxed mb-8">{policy.intro}</p>
        <div className="space-y-8">
          {policy.sections.map(s => (
            <section key={s.heading}>
              <h2 className="text-lg font-bold text-zinc-900 mb-2">{s.heading}</h2>
              <div className="text-sm text-zinc-700 leading-relaxed">{s.body}</div>
            </section>
          ))}
        </div>
        <nav className="mt-12 pt-6 border-t border-zinc-100 flex flex-wrap gap-x-5 gap-y-2 text-sm text-zinc-500" aria-label="Policies">
          <Link to="/privacy-policy" className="hover:text-black">Privacy Policy</Link>
          <Link to="/terms" className="hover:text-black">Terms &amp; Conditions</Link>
          <Link to="/cancellation-policy" className="hover:text-black">Cancellation &amp; Refund</Link>
          <Link to="/shipping" className="hover:text-black">Shipping</Link>
        </nav>
      </article>
    </div>
  )
}
