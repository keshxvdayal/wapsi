"use client";
import { Button, cx, Field, Input, Notice, Skeleton, Textarea } from "@wapsi/ui";
import { ExternalLink, Heart, Star } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage, useApi } from "@/lib/client";

const LABELS = ["", "Very poor", "Poor", "Okay", "Good", "Loved it"];

/**
 * Guest feedback. After submitting, EVERY guest is offered the public review link, whatever
 * their rating: asking only happy guests for reviews isn't allowed.
 */
export default function FeedbackForm() {
  const { token } = useParams<{ token: string }>();
  const info = useApi<{ restaurant: string; outlet: string; tags: string[] }>(`/public/feedback/${token}`, [token]);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [phone, setPhone] = useState("");
  const [done, setDone] = useState<{ reviewUrl: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ reviewUrl: string | null }>(`/public/feedback/${token}`, { rating, tags, comment: comment || undefined, phone: phone || undefined });
      setDone(r);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (info.error)
    return (
      <main id="main" className="mx-auto max-w-md p-4">
        <Notice tone="bad">{errorMessage(info.error)}</Notice>
      </main>
    );
  const restaurant = info.data?.restaurant.replace(" (DEMO)", "");
  const shown = hover || rating;

  return (
    <main id="main" className="flex min-h-dvh items-start justify-center bg-stone-100 px-4 py-10">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-lg ring-1 ring-stone-200">
        {done ? (
          <div className="flex flex-col items-center py-6 text-center">
            <span className="flex size-16 items-center justify-center rounded-full bg-rose-50 text-rose-500">
              <Heart className="size-8 fill-current" />
            </span>
            <h1 className="mt-4 text-2xl font-semibold">Thank you!</h1>
            <p className="mt-1 text-stone-600">{rating <= 3 ? `We're sorry it wasn't great. The ${restaurant} team reads every response and will do better.` : `The ${restaurant} team will be glad to hear it.`}</p>
            {done.reviewUrl && (
              <a href={done.reviewUrl} target="_blank" rel="noreferrer" className="mt-6 w-full">
                <Button variant="secondary" size="lg" className="w-full" icon={<ExternalLink className="size-4" />}>
                  Share your experience on Google
                </Button>
              </a>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-5">
            <div className="text-center">
              {info.data ? <div className="text-xs font-semibold tracking-widest text-brand-700 uppercase">{restaurant}</div> : <Skeleton className="mx-auto h-4 w-32" />}
              <h1 className="mt-2 text-2xl font-semibold">How was your visit?</h1>
              {info.data && <p className="text-sm text-stone-500">{info.data.outlet}</p>}
            </div>
            <fieldset>
              <legend className="sr-only">Rating</legend>
              <div className="flex justify-center gap-2" onMouseLeave={() => setHover(0)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" aria-label={`${n} star${n === 1 ? "" : "s"}: ${LABELS[n]}`} aria-pressed={rating === n} onMouseEnter={() => setHover(n)} onClick={() => setRating(n)} className="rounded-lg p-1 focus-visible:outline-2 focus-visible:outline-brand-600">
                    <Star className={cx("size-11 transition-transform", n <= shown ? "scale-105 fill-amber-400 text-amber-400" : "fill-stone-100 text-stone-300")} />
                  </button>
                ))}
              </div>
              <p className="mt-2 h-5 text-center text-sm font-medium text-stone-700">{LABELS[shown]}</p>
            </fieldset>
            {rating > 0 && (
              <>
                <div>
                  <p className="mb-2 text-sm font-medium">{rating >= 4 ? "What did you like?" : "What could be better?"}</p>
                  <div className="flex flex-wrap gap-2">
                    {info.data?.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={tags.includes(t)}
                        onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))}
                        className={cx("rounded-full px-3.5 py-2 text-sm font-medium ring-1 ring-inset", tags.includes(t) ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-stone-700 ring-stone-200")}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <Field label="Anything else? (optional)" htmlFor="c">
                  <Textarea id="c" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
                </Field>
                <Field label="Your mobile (optional)" hint={rating <= 3 ? "So the manager can get back to you." : "Links this to your rewards."} htmlFor="ph">
                  <Input id="ph" type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </Field>
                {error && <Notice tone="bad">{error}</Notice>}
                <Button size="lg" loading={busy} className="h-12">
                  Send feedback
                </Button>
              </>
            )}
          </form>
        )}
      </div>
    </main>
  );
}
