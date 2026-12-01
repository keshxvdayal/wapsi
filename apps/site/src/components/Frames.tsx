/* eslint-disable @next/next/no-img-element */
/** Device frames for product screenshots (original illustrations). */

export function BrowserFrame({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl bg-stone-900 shadow-2xl ring-1 ring-white/10 ${className}`}>
      <div className="flex items-center gap-1.5 bg-stone-800 px-3 py-2">
        <span className="size-2.5 rounded-full bg-rose-400/80" />
        <span className="size-2.5 rounded-full bg-amber-400/80" />
        <span className="size-2.5 rounded-full bg-emerald-400/80" />
        <span className="ml-3 hidden h-5 flex-1 rounded-md bg-stone-700/70 sm:block" />
      </div>
      <img src={src} alt={alt} width={1440} height={900} className="block w-full" loading="lazy" />
    </div>
  );
}

export function PhoneFrame({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  return (
    <div className={`rounded-[2.2rem] bg-stone-900 p-2 shadow-2xl ring-1 ring-white/10 ${className}`}>
      <div className="overflow-hidden rounded-[1.7rem] bg-white">
        <img src={src} alt={alt} width={390} height={844} className="block w-full" loading="lazy" />
      </div>
    </div>
  );
}
