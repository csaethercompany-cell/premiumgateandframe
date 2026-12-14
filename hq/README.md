# Liquid HQ

The owner's phone app for Liquid: every branch live, from anywhere, and approvals on the go.

## How it works

- Each shop computer keeps its own data, locked, as before.
- While a shop computer is online, Liquid sends a short update every minute: today's takings per branch, the last 14 days, today's sales, open shifts, stock that is low or out, and requests or expenses waiting.
- The update is locked (AES-256-GCM) on the shop computer with the company's HQ key before it leaves. The relay (this folder, a Cloudflare Worker) stores only locked text and two token hashes. It cannot read anything.
- The phone link carries the key after `#`, which browsers never send to a server. The phone opens the updates itself.
- An approval made on the phone is locked the same way and left for the computer that holds the request. That computer carries it out within a minute, as the owner or admin who linked it, and the result shows on the phone.
- If a phone is lost, any linked computer can make a new phone link. The old link stops working at once.

## Put it online (free Cloudflare plan, once)

1. Make a free account at dash.cloudflare.com. Open **Workers & Pages** once. If it asks, choose a workers.dev name (for example your company name).
2. Copy your **Account ID** (Workers & Pages, Account details).
3. Make an API token: **My Profile**, **API Tokens**, **Create Token**, template **Edit Cloudflare Workers**, then Create. Copy it.
4. In GitHub, open this repository's **Settings**, **Secrets and variables**, **Actions**, and add three repository secrets:
   - `CLOUDFLARE_API_TOKEN`: the token from step 3
   - `CLOUDFLARE_ACCOUNT_ID`: the Account ID from step 2
   - `HQ_SETUP_KEY`: a long password you make up (16 characters or more). Keep it: Liquid asks for it once.
5. In GitHub, open **Actions**, **Liquid HQ relay**, the latest run, and choose **Re-run all jobs**. The run's summary shows your HQ address, like `https://liquid-hq.yourname.workers.dev`.

## Link the shop computers and the phone

1. On the first shop computer: Liquid, **Settings**, **HQ**, **Start HQ**. Type the HQ address and the setup key.
2. Choose **Show the phone code**. Scan it with the iPhone camera, open the link, then **Share**, **Add to Home Screen**.
3. On each other shop computer: on the first computer choose **Show the computer code** and copy it. On the other computer: **Settings**, **HQ**, **Join HQ**, paste it. To move the code, send it to yourself only (for example WhatsApp "Message yourself") and delete it after.

## Free plan limits

The Workers Free plan allows 100,000 requests a day. Each shop computer uses about 2,000 to 3,000 a day, and an open phone about 180 an hour. That is plenty for a few branches. A business with many computers would move to the paid Workers plan.

## Try it on a computer

`npx wrangler dev` in this folder, with `HQ_SETUP_KEY=...` in a `.dev.vars` file, serves it at http://127.0.0.1:8787. Liquid accepts a plain http address only for this computer itself.
