import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BUSINESS_EMAIL, BUSINESS_NAME, BUSINESS_PHONE_DISPLAY, BUSINESS_PHONE_TEL } from "../lib/business";
import { pageMetadata } from "../lib/seo";

// The 2026 Christmas card as a page, so it can be texted to people with only a phone
// number. Matches the email card in Local/christmas-card/christmas-card-2026.html.
// Unlisted: noindex and left out of the sitemap. The share image (the text-message
// link preview) was rendered once to match the card; it isn't made by social-images.

export const metadata: Metadata = pageMetadata({
  title: `Merry Christmas from ${BUSINESS_NAME}`,
  absolute: true,
  description: "Thank you for a wonderful 2026. Wishing you a merry Christmas and a bright new year.",
  path: "/merry-christmas-2026",
  noindex: true,
  image: {
    url: "/social-media-posts/merry-christmas-2026.jpg",
    width: 1200,
    height: 630,
    alt: `Merry Christmas and a bright New Year from ${BUSINESS_NAME}`,
  },
});

/** Tree tiers, purple at the top to amber at the base, as in the email card. */
const TIERS = [
  { w: 22, c: "#7c3aed" },
  { w: 48, c: "#9a3cee" },
  { w: 74, c: "#b941ee" },
  { w: 100, c: "#d946ef" },
  { w: 126, c: "#e65fb0" },
  { w: 152, c: "#ee7e6a" },
  { w: 178, c: "#f59e0b" },
];

const GRADIENT = "linear-gradient(90deg,#7c3aed 0%,#d946ef 55%,#f59e0b 100%)";
const SERIF = { fontFamily: "Georgia, 'Times New Roman', serif" };

function Snow({ flip = false }: { flip?: boolean }) {
  const a = flip ? "❄" : "✦";
  const b = flip ? "✦" : "❄";
  return (
    <div aria-hidden className="overflow-hidden whitespace-nowrap text-sm tracking-[22px] text-[#5a5270]">
      {`${a} · ${b} · ${a} · ${b} · ${a}`}
    </div>
  );
}

export default function MerryChristmasPage() {
  return (
    <div className="min-h-screen bg-[#f4f2f8] px-3 py-12 sm:py-20">
      <article className="mx-auto max-w-[600px] overflow-hidden rounded-2xl bg-[#fffaf2] text-[#201a2e] shadow-sm">
        <div className="h-2" style={{ backgroundImage: GRADIENT }} />

        <header className="bg-[#201a2e] px-6 pb-9 pt-7 text-center">
          <Snow />
          <div aria-hidden className="pb-1.5 pt-[18px] text-[34px] leading-[34px] text-[#f59e0b]">
            ★
          </div>
          <div aria-hidden className="flex flex-col items-center gap-[5px]">
            {TIERS.map((t) => (
              <div key={t.w} className="h-3 rounded-[3px]" style={{ width: t.w, backgroundColor: t.c }} />
            ))}
            <div className="-mt-[5px] h-4 w-[22px] rounded-b-[3px] bg-[#5a5270]" />
          </div>
          <h1 className="pb-2 pt-7 text-[40px] leading-[48px] text-white sm:text-[46px] sm:leading-[52px]" style={SERIF}>
            Merry Christmas
          </h1>
          <p className="text-xs font-bold uppercase tracking-[4px] text-[#f59e0b]">&amp; a bright New Year</p>
          <div className="pt-6">
            <Snow flip />
          </div>
        </header>

        <div className="px-7 pb-2 pt-9 text-base leading-[26px] sm:px-11">
          <p className="mb-[18px] text-[22px] leading-[30px] text-[#7c3aed]" style={SERIF}>
            Thank you for a wonderful 2026.
          </p>
          <p className="mb-[18px]">
            To every client, neighbor and friend who trusted us with a website, a logo, a print job, or just a quick
            question this year: thank you. Small businesses are the heart &amp; soul of our towns, and it has been a
            joy helping yours look its best.
          </p>
          <p className="mb-[18px]">
            Wishing you a wonderful Christmas, good time with the people you love, and a happy, healthy 2027. I hope
            these festive days bring a chance to pause, reflect on the past year, and look forward to what&rsquo;s
            ahead.
          </p>
          <p>Warmly,</p>
        </div>

        <div className="flex items-center gap-3.5 px-7 pb-9 pt-3.5 sm:px-11">
          <Image
            src="/brand/rm-logo-128.png"
            width={52}
            height={52}
            alt={BUSINESS_NAME}
            className="rounded-xl"
          />
          <span className="text-lg font-bold">{BUSINESS_NAME}</span>
        </div>

        <footer className="bg-[#fff2e2] px-6 py-[18px] text-center text-[13px] leading-5 text-[#5a5270]">
          <Link href="/" className="font-bold text-[#7c3aed]">
            rmartincreative.com
          </Link>
          <span aria-hidden>&nbsp;·&nbsp;</span>
          <a href={BUSINESS_PHONE_TEL}>{BUSINESS_PHONE_DISPLAY}</a>
          <span aria-hidden>&nbsp;·&nbsp;</span>
          <a href={`mailto:${BUSINESS_EMAIL}`}>{BUSINESS_EMAIL}</a>
        </footer>

        <div className="h-2" style={{ backgroundImage: GRADIENT }} />
      </article>
    </div>
  );
}
