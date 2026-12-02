/**
 * Plain-language copy in English and Hindi. Rule (Section 10): say what the owner gets,
 * not the jargon ("bring back guests who haven't visited in 30 days", not "reactivation cohort").
 */
export type Locale = "en" | "hi";

const en = {
  "nav.home": "Home",
  "nav.program": "Rewards program",
  "nav.guests": "Guests",
  "nav.campaigns": "Messages",
  "nav.settings": "Settings",
  "nav.counter": "Counter screen",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.continue": "Continue",
  "common.back": "Back",
  "common.loading": "Loading…",
  "common.signout": "Sign out",
  "login.title": "Sign in",
  "login.subtitle": "We'll send a 6-digit code. No password needed.",
  "login.emailOrPhone": "Email or mobile number",
  "login.sendCode": "Send code",
  "login.code": "6-digit code",
  "login.verify": "Sign in",
  "onboard.title": "Set up your rewards in a few minutes",
  "onboard.step1": "Your restaurant",
  "onboard.step2": "Pick a starting program",
  "onboard.step3": "Check the numbers",
  "onboard.publish": "Go live",
  "dash.title": "How you're doing",
  "dash.liability": "What you owe in rewards",
  "counter.title": "Counter",
  "counter.phone": "Guest mobile number",
  "counter.amount": "Bill amount (₹)",
  "counter.consent": "Guest agrees to get reward updates on WhatsApp",
  "counter.marketing": "…and occasional offers",
  "counter.record": "Record bill",
  "counter.redeem": "Use rewards",
  "counter.offline": "Offline: bills are saved on this device and sent when you're back online.",
  "campaign.audience.lapsed30": "Guests who haven't visited in 30+ days",
  "campaign.audience.lapsed60": "Guests who haven't visited in 60+ days",
  "campaign.audience.regulars": "Regulars (5+ visits)",
  "campaign.audience.new": "New guests (1 visit)",
  "campaign.audience.everyone": "Everyone who agreed to offers",
  "campaign.holdout": "Keep a test group",
  "campaign.holdout.help": "We won't message a random few guests, so we can show you how many visits the message actually caused.",
  "campaign.cost": "Estimated cost",
  "campaign.approve": "Approve and send",
  "wallet.balance": "Your balance",
  "wallet.next": "Next reward",
  "join.title": "Join rewards",
  "collect.title": "Collect your reward",
  "collect.button": "Collect",
  "collect.stamp": "stamp",
  "collect.done": "Added to your card",
} as const;

export type MessageKey = keyof typeof en;

const hi: Record<MessageKey, string> = {
  "nav.home": "होम",
  "nav.program": "रिवॉर्ड प्रोग्राम",
  "nav.guests": "मेहमान",
  "nav.campaigns": "मैसेज",
  "nav.settings": "सेटिंग्स",
  "nav.counter": "काउंटर स्क्रीन",
  "common.save": "सेव करें",
  "common.cancel": "रद्द करें",
  "common.continue": "आगे बढ़ें",
  "common.back": "वापस",
  "common.loading": "लोड हो रहा है…",
  "common.signout": "साइन आउट",
  "login.title": "साइन इन करें",
  "login.subtitle": "हम 6 अंकों का कोड भेजेंगे। पासवर्ड की ज़रूरत नहीं।",
  "login.emailOrPhone": "ईमेल या मोबाइल नंबर",
  "login.sendCode": "कोड भेजें",
  "login.code": "6 अंकों का कोड",
  "login.verify": "साइन इन",
  "onboard.title": "कुछ ही मिनटों में अपने रिवॉर्ड्स सेट करें",
  "onboard.step1": "आपका रेस्टोरेंट",
  "onboard.step2": "शुरुआती प्रोग्राम चुनें",
  "onboard.step3": "नंबर जाँच लें",
  "onboard.publish": "लाइव करें",
  "dash.title": "आपका हाल",
  "dash.liability": "रिवॉर्ड्स में आपकी देनदारी",
  "counter.title": "काउंटर",
  "counter.phone": "मेहमान का मोबाइल नंबर",
  "counter.amount": "बिल की रकम (₹)",
  "counter.consent": "मेहमान WhatsApp पर रिवॉर्ड अपडेट पाने के लिए राज़ी है",
  "counter.marketing": "…और कभी-कभी ऑफ़र भी",
  "counter.record": "बिल दर्ज करें",
  "counter.redeem": "रिवॉर्ड इस्तेमाल करें",
  "counter.offline": "ऑफ़लाइन: बिल इस डिवाइस पर सेव हैं और ऑनलाइन होते ही भेज दिए जाएँगे।",
  "campaign.audience.lapsed30": "जो मेहमान 30+ दिनों से नहीं आए",
  "campaign.audience.lapsed60": "जो मेहमान 60+ दिनों से नहीं आए",
  "campaign.audience.regulars": "नियमित मेहमान (5+ विज़िट)",
  "campaign.audience.new": "नए मेहमान (1 विज़िट)",
  "campaign.audience.everyone": "ऑफ़र के लिए राज़ी सभी मेहमान",
  "campaign.holdout": "एक टेस्ट ग्रुप रखें",
  "campaign.holdout.help": "कुछ मेहमानों को हम मैसेज नहीं भेजेंगे, ताकि दिखा सकें कि मैसेज से असल में कितनी विज़िट बढ़ीं।",
  "campaign.cost": "अनुमानित खर्च",
  "campaign.approve": "मंज़ूर करें और भेजें",
  "wallet.balance": "आपका बैलेंस",
  "wallet.next": "अगला रिवॉर्ड",
  "join.title": "रिवॉर्ड्स से जुड़ें",
  "collect.title": "अपना रिवॉर्ड लें",
  "collect.button": "लें",
  "collect.stamp": "स्टैम्प",
  "collect.done": "आपके कार्ड में जुड़ गया",
};

const dicts: Record<Locale, Record<MessageKey, string>> = { en, hi };

export function t(locale: Locale, key: MessageKey): string {
  return dicts[locale][key] ?? en[key];
}

/** Display a UTC timestamp in IST (store UTC, display IST). */
export function formatIST(d: string | Date, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }, locale: Locale = "en"): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata", ...opts }).format(new Date(d));
}

export function formatRupees(paise: number, locale: Locale = "en"): string {
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", { style: "currency", currency: "INR", maximumFractionDigits: paise % 100 === 0 ? 0 : 2 }).format(paise / 100);
}
