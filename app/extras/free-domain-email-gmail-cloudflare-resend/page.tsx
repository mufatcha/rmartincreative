import ExtraArticle, { extraArticleMetadata, type ArticleContent } from "../../components/ExtraArticle";

const SLUG = "free-domain-email-gmail-cloudflare-resend";
const HOSTING = "/services/website-design-development/website-hosting";

export function generateMetadata() {
  return extraArticleMetadata(SLUG);
}

// Example address used throughout the steps.
const ADDRESS = "hello@yourbusiness.com";

const CONTENT: ArticleContent = {
  headline: "Free @YourDomain Email in ~~Gmail~~ Thunderbird with Cloudflare & Resend",
  notice: {
    heading: "Heads up: sending from Gmail stops working in January 2027",
    body: [
      "Google is ending Gmail's **Send mail as** feature for non-Google addresses in January 2027, and is restricting new setups before then ([Google's announcement](https://support.google.com/mail/answer/17101213)). Step 3 of this guide relies on that feature, so you won't be able to send from your domain inside a free Gmail account anymore.",
      "Receiving still works: Cloudflare Email Routing (Step 1) will keep forwarding your domain's email to Gmail. To keep sending from your domain, Google recommends Google Workspace or a desktop email app (which can still send through Resend).",
    ],
  },
  intro: [
    `An email address like \`${ADDRESS}\` looks far more professional than a Gmail or Yahoo address on a business card, an invoice, or a quote. Most people assume it means paying a monthly fee for Google Workspace, for every person. It doesn't have to.`,
    "Here's how to set up free custom domain email ~~in the personal Gmail you already use~~ in Thunderbird~~, connected to the personal Gmail you already use~~, so you can send and receive from your own domain with ~~three~~ four free services. It's the cheapest way to get a professional email address for a one-person business: the only cost is your domain name. Setup takes about 30 minutes, and once it's done, you won't have to think about it again.",
  ],
  blocks: [
    {
      type: "numbered",
      heading: "How Cloudflare Email Routing, Resend, ~~and Gmail~~ and Thunderbird work together",
      items: [
        {
          title: "Cloudflare receives your email",
          body: `Cloudflare Email Routing catches every message sent to \`${ADDRESS}\` and forwards it to your Gmail inbox. It's free, but your domain has to use Cloudflare for its DNS (the settings that tell the internet where your website and email live).`,
        },
        {
          title: "Resend sends your email",
          body: "Cloudflare only forwards mail in; it can't send. Resend handles sending, so your replies come from your own domain and are signed so other email providers can tell they're really from you.",
        },
        {
          title: "~~Gmail is where you read and write~~ Thunderbird is where you read and write",
          body: "~~Everything comes together in Gmail.~~ Everything comes together in Thunderbird. Messages to your domain arrive in your Gmail inbox, which Thunderbird shows on your computer, and your domain address can be set as the default “From” address, so every email you write or reply to in Thunderbird goes out from your domain automatically.",
        },
      ],
    },
    {
      type: "bullets",
      heading: "What you'll need",
      items: [
        "**A domain name** using Cloudflare for its DNS. If your domain is registered somewhere else, you can usually switch its nameservers to Cloudflare for free and keep your registrar.",
        "**A Gmail account.** A free @gmail.com account works fine.",
        "**Thunderbird**, a free email app for your computer, from thunderbird.net.",
        "**A free Resend account** from resend.com.",
      ],
    },
    {
      type: "steps",
      heading: "Step 1: Forward incoming email with Cloudflare",
      items: [
        "Log in to Cloudflare and select your domain.",
        "Go to **Email** → **Email Routing** and click **Get started**.",
        `Create your custom address, like \`${ADDRESS}\`, and choose your Gmail address as the destination.`,
        "Cloudflare emails your Gmail a verification link. Open it and click **Verify email address**.",
        "When Cloudflare offers to add the email DNS records it needs, click **Add records and enable**.",
        `Send a test message to \`${ADDRESS}\` from another email account. It should show up in Gmail within a minute or two.`,
      ],
      note: "Want info@, billing@, and anything else to reach you too? Turn on the **catch-all** address in Email Routing and point it at your Gmail.",
    },
    {
      type: "steps",
      heading: "Step 2: Set up sending with Resend",
      items: [
        "Sign up for a free account at resend.com.",
        "Go to **Domains** → **Add Domain** and enter your domain.",
        "Resend lists a few DNS records to add. If it offers to set them up automatically with Cloudflare, use that. Otherwise, in Cloudflare go to **DNS** → **Records** and add each one exactly as shown.",
        "Back in Resend, click **Verify**. It's often verified within minutes, though DNS changes can take longer.",
        "Go to **API Keys** → **Create API Key**. Give it **Sending access**, limit it to your domain, and copy the key (it starts with `re_`). Resend only shows it once, so keep it handy for the next step.",
      ],
      note: "Resend's records go on a separate “send” subdomain, so they won't clash with the records Cloudflare added in Step 1.",
    },
    {
      type: "steps",
      heading: "Step 3: Set up Resend SMTP in Gmail's “Send mail as” settings",
      retired:
        "No longer recommended: Gmail is ending “Send mail as” for non-Google addresses in January 2027 and is already restricting new setups. Use Thunderbird instead (Steps 3a and 3b).",
      items: [
        "In Gmail on a computer, click the gear icon → **See all settings** → **Accounts and Import**.",
        "Next to **Send mail as**, click **Add another email address**.",
        `Enter your name and \`${ADDRESS}\`, leave **Treat as an alias** checked, and click **Next Step**.`,
        "Fill in the server settings: SMTP Server `smtp.resend.com`, Port `587`, Username `resend`, and your Resend API key as the password. Leave **Secured connection using TLS** selected and click **Add Account**.",
        `Gmail sends a confirmation email to \`${ADDRESS}\`, and thanks to Step 1, it lands right in your Gmail. Click the link or enter the code.`,
        "Back in **Accounts and Import**, click **make default** next to your domain address, so every new email and reply goes out from it automatically.",
      ],
      note: "The default carries over to the Gmail app on your phone, so you can send professional business emails from your phone, for free. To send from a different address now and then, just tap the “From” line.",
    },
    {
      type: "steps",
      heading: "Step 3a (new): Receive your email in Thunderbird",
      items: [
        "Download Thunderbird, a free email app, from thunderbird.net and install it on your computer.",
        "Open Thunderbird. The account setup screen opens the first time; later, you can get to it from the menu (☰) → **New Account** → **Existing Email**.",
        "Enter your name and your **Gmail** address. Leave the password blank, and click **Continue**.",
        "Thunderbird finds Gmail's settings on its own. Make sure **IMAP** is selected, then click **Done**.",
        "A Google sign-in window opens. Sign in to your Gmail account and click **Allow** (or **Continue**) to let Thunderbird read and send your Gmail.",
        `Your Gmail inbox and folders load in Thunderbird. Send a test message to \`${ADDRESS}\` from another email account: Cloudflare forwards it to Gmail, and it shows up in Thunderbird's inbox within a minute or two.`,
      ],
      note: "IMAP keeps Thunderbird and Gmail in sync: read, file, or delete a message in one, and it changes in the other, including the Gmail app on your phone. There's nothing to turn on in Gmail; IMAP access is always on.",
    },
    {
      type: "steps",
      heading: "Step 3b (new): Send from your domain with Thunderbird",
      items: [
        "In Thunderbird, click the menu (☰) → **Account Settings**, then **Outgoing Server (SMTP)** at the bottom of the list on the left, and click **Add**.",
        "Fill in the server: Server Name `smtp.resend.com`, Port `587`, Connection security **STARTTLS**, Authentication method **Normal password**, User Name `resend`. Click **OK**.",
        `Still in **Account Settings**, click your Gmail account, then **Manage Identities** → **Add**. Enter your name and \`${ADDRESS}\`, choose \`smtp.resend.com\` as the **Outgoing Server**, and click **OK**.`,
        "Select the new identity and click **Set Default**, so every new email goes out from your domain.",
        "Send a test email to another account. When Thunderbird asks for the password for `smtp.resend.com`, paste your Resend API key and check **Use Password Manager** so it remembers it.",
      ],
      note: `When you reply to a message sent to \`${ADDRESS}\`, Thunderbird replies from that address automatically. Your email still lands in Gmail, so you can read it anywhere, but to send from your domain, write it in Thunderbird: Gmail itself sends from your Gmail address.`,
    },
    {
      type: "steps",
      heading: "Step 4 (recommended): Add a DMARC record in Cloudflare",
      items: [
        "In Cloudflare, go to **DNS** → **Records** → **Add record**.",
        "Choose type **TXT**, enter `_dmarc` as the name, and `v=DMARC1; p=none;` as the content. Save.",
      ],
      note: "DMARC works alongside the records Resend added in Step 2 to authenticate your email. It tells Gmail, Yahoo, and other providers that your domain has an email policy, a small step that helps your messages reach the inbox instead of spam.",
    },
    {
      type: "text",
      heading: "A free alternative to Google Workspace for small businesses",
      paragraphs: [
        "It depends on what you need. Google Workspace is a paid plan, billed per person, that gives each person a separate mailbox plus shared calendars, Drive storage, and admin controls. For a growing team, it's worth it.",
        "For freelancers, one-person businesses, and small teams, this free setup does the job without a monthly subscription: a professional address, with mail arriving in the Gmail inbox you already know and sent from your domain through Thunderbird.",
      ],
    },
  ],
  cta: {
    heading: "Want it set up for you?",
    body: "Custom domain email forwarding comes with every small business starter website I build, and I can set up sending from your domain, too. Already have a site? I can do the whole setup on its own.",
    serviceId: "website",
    button: "Ask about domain email",
    link: { href: HOSTING, label: "Website hosting & management" },
  },
  faqs: [
    {
      question: "Can I really get a custom business email address for free?",
      answer:
        "Yes, for typical small business use. With your domain on Cloudflare DNS and a free Resend account, you get a free business email address that ~~works right in Gmail~~ arrives in Gmail and sends from Thunderbird. Gmail, Thunderbird, and Cloudflare Email Routing are free, and Resend's free plan currently includes up to 3,000 emails a month (100 a day), which is plenty for everyday business email. You still pay for your domain name itself.",
    },
    {
      question: "Will people see my Gmail address when I send from my domain?",
      answer:
        "No. When you send from your domain address, the recipient sees only that address, and their replies come back to it.",
    },
    {
      question: "Why are my custom domain emails going to spam, and how do I fix it?",
      answer:
        "Usually it's missing authentication. Check that your domain shows as verified in Resend, that your email app is sending through smtp.resend.com, and that you've added a DMARC record (Step 4). Together, those prove your messages really come from your domain, which is what email providers check. No one can promise every message reaches every inbox, but this is the same kind of authentication big senders use.",
    },
    {
      question: "What are the Resend SMTP settings?",
      answer:
        "SMTP server smtp.resend.com, port 587 with STARTTLS (or port 465 with SSL/TLS), username resend, and your Resend API key as the password. In Thunderbird, add them under Account Settings → Outgoing Server (SMTP). Gmail's “Send mail as” used the same settings, but Gmail is ending that option for non-Google addresses in January 2027.",
    },
    {
      question: "Can I have more than one address, like info@ and billing@?",
      answer:
        "Yes. Add each address in Cloudflare Email Routing (or use the catch-all), and add each one as an identity in Thunderbird (Step 3b) so you can reply from it.",
    },
    {
      question: "Can I use this setup to send newsletters?",
      answer:
        "It isn't meant for that. Newsletters need an email marketing platform that handles sign-ups, unsubscribes, and bulk sending. See [email marketing](/services/email-marketing) for that.",
    },
    {
      question: "Does my domain have to be on Cloudflare?",
      answer:
        "For Cloudflare Email Routing, yes: Cloudflare has to manage your domain's DNS. Moving your DNS to Cloudflare is free, and you can usually keep your domain registered where it is. It's also how I host websites, so many of my clients are already set up.",
    },
  ],
};

export default function FreeDomainEmailPage() {
  return <ExtraArticle slug={SLUG} content={CONTENT} />;
}
