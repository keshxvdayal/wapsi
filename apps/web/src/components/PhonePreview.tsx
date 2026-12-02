"use client";
/** A phone-style WhatsApp chat preview (original illustration, not a reproduction of WhatsApp's UI). */
export function PhonePreview({ sender, body, footer }: { sender: string; body: string; footer?: string }) {
  return (
    <div className="mx-auto w-full max-w-[280px] rounded-[2rem] bg-stone-900 p-2.5 shadow-xl">
      <div className="overflow-hidden rounded-[1.5rem] bg-[#efe9e1]">
        <div className="flex items-center gap-2 bg-cocoa-800 px-4 py-3 text-white">
          <span className="flex size-7 items-center justify-center rounded-full bg-white/20 text-xs font-semibold">{sender.slice(0, 1)}</span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{sender}</div>
            <div className="text-[10px] text-white/70">Business account</div>
          </div>
        </div>
        <div className="min-h-56 p-3">
          <div className="max-w-[92%] rounded-xl rounded-tl-sm bg-white px-3 py-2 text-[13px] leading-snug text-stone-900 shadow-sm">
            {body.split("\n").map((l, i) => (
              <p key={i}>{l}</p>
            ))}
            <div className="mt-1 text-right text-[10px] text-stone-400">{footer ?? "12:30"}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
