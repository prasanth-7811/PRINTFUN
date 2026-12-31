import { useState } from 'react'

/** Profile photo (e.g. from Google), or the first letter of the name if there is none or it fails to load. */
export default function Avatar({ name, src, className = 'w-10 h-10 text-sm' }: { name?: string; src?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  if (src && !broken && /^https:\/\//.test(src)) {
    return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)}
      className={`${className} rounded-full object-cover bg-zinc-100 shrink-0`} />
  }
  return (
    <span className={`${className} rounded-full bg-zinc-900 text-white flex items-center justify-center font-bold shrink-0`}>
      {name?.[0]?.toUpperCase() || '?'}
    </span>
  )
}
