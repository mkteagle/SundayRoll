import { origin, pageMetadata } from "@/lib/public-site";
import Link from "next/link";
import { NavIcon } from "@/components/kx/icons";
import "./landing.css";

const setupPath = "/docs/getting-started/installation";
const appStore = "https://teag.me/r/9Ltt9LRG";

const title = "SundayRoll — Self-hosted family photo library";
const description = "Store family photos and videos on your own NAS or server. Give everyone a sign-in, search by people and places, and import Google Takeout archives.";
export const metadata = pageMetadata("/", title, description);

function Arrow() {
  return <NavIcon d="M4 12h15m-6-6 6 6-6 6" size={18} />;
}

export default function HomePage() {
  return (
    <div className="kx kr-public kr-landing">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        "@context": "https://schema.org", "@type": "SoftwareApplication", name: "SundayRoll",
        url: origin + "/", applicationCategory: "MultimediaApplication", operatingSystem: "Web, iOS",
        description, image: origin + "/landing/picnic.webp", softwareHelp: origin + "/docs",
      }) }} />
      <header className="kr-public-nav kr-landing-container">
        <Link href="/" aria-label="Sunday Roll home">
          <img src="/brand/wordmark-384.webp" width="154" height="33" alt="Sunday Roll" />
        </Link>
        <nav aria-label="Main">
          <a href="#how-it-works">How it works</a>
          <a href="#self-hosting">Self-hosting</a>
          <Link prefetch={false} href="/login" className="kr-nav-signin">Sign in</Link>
        </nav>
      </header>

      <main>
        <section aria-labelledby="landing-title">
          <div className="kr-landing-intro kr-landing-container">
            <h1 id="landing-title">One family photo library.</h1>
            <p>Keep your photos and videos together on your own NAS or server.</p>
            <div className="kr-landing-actions">
              <Link prefetch={false} className="kr-primary" href="/demo">Explore the demo <Arrow /></Link>
              <Link className="kr-landing-setup-link" prefetch={false} href={setupPath}>Set up Sunday Roll <Arrow /></Link>
            </div>
          </div>
          <img
            className="kr-landing-hero-photo"
            src="/landing/picnic.webp"
            srcSet="/landing/picnic-540.webp 540w, /landing/picnic-780.webp 780w, /landing/picnic.webp 930w"
            sizes="100vw"
            width="930"
            height="494"
            fetchPriority="high"
            alt="A laughing child embraces her mom at a sunny picnic"
          />
        </section>

        <section className="kr-landing-features kr-landing-container" id="how-it-works" aria-labelledby="landing-features-title">
          <h2 id="landing-features-title">Find the days you remember.</h2>
          <p>Your photos and videos, organized and easy to explore.</p>
          <div className="kr-landing-photo-strip">
            <img src="/landing/hiking.webp" width="285" height="187" loading="lazy" alt="Family hiking on a mountain trail" />
            <img src="/landing/dog.webp" width="270" height="187" loading="lazy" alt="Child playing with a golden retriever" />
            <img src="/landing/beach.webp" width="265" height="187" loading="lazy" alt="Family running into the surf at sunset" />
          </div>
          <div className="kr-landing-feature-grid">
            <article>
              <h3>Browse your memories.</h3>
              <p><Link prefetch={false} href="/docs/features/together">Find photos of two people together</Link>, or browse by date and place.</p>
            </article>
            <article>
              <h3>Bring in your family.</h3>
              <p><Link prefetch={false} href="/docs/household/accounts">Invite your household</Link>. Everyone can browse and upload. Only <Link prefetch={false} href="/docs/household/roles">admins</Link> can delete photos.</p>
            </article>
            <article>
              <h3>Keep what’s yours.</h3>
              <p>Keep your originals on your storage. <Link prefetch={false} href="/docs/features/upload">Import Google Takeout archives</Link> with the command-line tool.</p>
            </article>
            <article>
              <h3>Take it anywhere.</h3>
              <p>Use Sunday Roll on <a href={appStore}>iPhone and iPad</a> to view, add, and share on the go.</p>
            </article>
          </div>
        </section>

        <section className="kr-landing-self-host" id="self-hosting" aria-labelledby="landing-self-host-title">
          <div className="kr-landing-container">
            <h2 id="landing-self-host-title">Self-host your family album.</h2>
            <p>You’ll need a Docker-capable NAS or Linux server. Check the <Link prefetch={false} href="/docs/getting-started/requirements">system requirements</Link> and review the <Link prefetch={false} href="/docs/self-hosting/nas">NAS setup guide</Link> before importing your originals.</p>
            <Link className="kr-primary" prefetch={false} href={setupPath}>Set up Sunday Roll <Arrow /></Link>
          </div>
        </section>
      </main>

      <footer className="kr-public-footer kr-landing-container">
        <Link href="/" aria-label="Sunday Roll home">
          <img src="/brand/wordmark-384.webp" width="108" height="23" alt="Sunday Roll" />
        </Link>
        <span>A private home for your family’s photos and videos.</span>
        <nav aria-label="Legal">
          <a href="https://github.com/mkteagle/SundayRoll">Source code</a>
          <Link prefetch={false} href="/docs">Docs</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </footer>
    </div>
  );
}
