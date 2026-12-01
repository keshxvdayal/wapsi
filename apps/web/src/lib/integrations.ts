"use client";
/** Browser-side helpers for third-party checkout and signup popups (scripts load on demand). */

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Couldn't load ${src}`));
    document.body.appendChild(s);
  });
}

export interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

/** Opens Razorpay Checkout for a server-created order. Resolves with the signed result, rejects if dismissed. */
export async function openRazorpay(opts: { keyId: string; orderId: string; amountPaise: number; name: string; description: string }): Promise<RazorpaySuccess> {
  await loadScript("https://checkout.razorpay.com/v1/checkout.js");
  return new Promise((resolve, reject) => {
    const Rzp = (window as unknown as { Razorpay: new (o: Record<string, unknown>) => { open: () => void } }).Razorpay;
    const rzp = new Rzp({
      key: opts.keyId,
      order_id: opts.orderId,
      amount: opts.amountPaise,
      currency: "INR",
      name: opts.name,
      description: opts.description,
      theme: { color: "#0f7f63" },
      handler: (res: RazorpaySuccess) => resolve(res),
      modal: { ondismiss: () => reject(new Error("Payment cancelled")) },
    });
    rzp.open();
  });
}

/**
 * Meta WhatsApp Embedded Signup. The restaurant logs in to Meta, picks or creates its own
 * WhatsApp Business Account and number; we receive a one-time code plus the IDs.
 */
export async function runEmbeddedSignup(opts: { appId: string; configId: string; graphVersion: string }): Promise<{ code: string; wabaId: string; phoneNumberId: string }> {
  await loadScript("https://connect.facebook.net/en_US/sdk.js");
  const FB = (window as unknown as { FB: { init: (o: Record<string, unknown>) => void; login: (cb: (r: { authResponse?: { code?: string } }) => void, o: Record<string, unknown>) => void } }).FB;
  FB.init({ appId: opts.appId, autoLogAppEvents: true, xfbml: false, version: opts.graphVersion });
  return new Promise((resolve, reject) => {
    let ids: { wabaId: string; phoneNumberId: string } | null = null;
    let code: string | null = null;
    const finish = () => {
      if (ids && code) {
        window.removeEventListener("message", onMessage);
        resolve({ code, ...ids });
      }
    };
    function onMessage(e: MessageEvent) {
      if (!e.origin.endsWith("facebook.com")) return;
      try {
        const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        if (d?.type === "WA_EMBEDDED_SIGNUP") {
          if (d.event === "FINISH" || d.event === "FINISH_ONLY_WABA") {
            ids = { wabaId: d.data.waba_id, phoneNumberId: d.data.phone_number_id };
            finish();
          } else if (d.event === "CANCEL") {
            window.removeEventListener("message", onMessage);
            reject(new Error("Signup cancelled"));
          }
        }
      } catch {
        /* not ours */
      }
    }
    window.addEventListener("message", onMessage);
    FB.login(
      (r) => {
        if (r.authResponse?.code) {
          code = r.authResponse.code;
          finish();
        } else {
          window.removeEventListener("message", onMessage);
          reject(new Error("Signup cancelled"));
        }
      },
      { config_id: opts.configId, response_type: "code", override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: "3" } },
    );
  });
}
