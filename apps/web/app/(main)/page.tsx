import Link from "next/link";
import { NavIcon } from "@/components/kx/icons";
import "./landing.css";

const setupPath = "/docs/getting-started/installation";
const appStore = "https://teag.me/r/9Ltt9LRG";

function Arrow() {
  return <NavIcon d="M4 12h15m-6-6 6 6-6 6" size={18} />;
}

export default function HomePage() {
  return (
    <div className="kx kr-public kr-landing">
      <header className="kr-public-nav kr-landing-container">
        <Link href="/" aria-label="Sunday Roll home">
          <img src="/brand/sunday-roll-wordmark.png" width="154" height="33" alt="Sunday Roll" />
        </Link>
        <nav aria-label="Main">
          <a href="#how-it-works">How it works</a>
          <a href="#self-hosting">Self-hosting</a>
          <Link href="/login" className="kr-nav-signin">Sign in</Link>
        </nav>
      </header>

      <main>
        <section aria-labelledby="landing-title">
          <div className="kr-landing-intro kr-landing-container">
            <h1 id="landing-title">Every little thing, together.</h1>
            <p>A private photo library for the people you love.</p>
            <div className="kr-landing-actions">
              <Link className="kr-primary" href="/login">Open your library <Arrow /></Link>
              <Link className="kr-landing-setup-link" href={setupPath}>Set up Sunday Roll <Arrow /></Link>
            </div>
          </div>
          <img
            className="kr-landing-hero-photo"
            src="/landing/picnic.webp"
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
              <p>Find photos and videos by people, albums, dates, and places.</p>
            </article>
            <article>
              <h3>Bring in your family.</h3>
              <p>Invite family to your private library so everyone can keep and share together.</p>
            </article>
            <article>
              <h3>Keep what’s yours.</h3>
              <p>Self-host on a NAS or your own server, with the originals on storage you control.</p>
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
            <p>Run Sunday Roll on your own NAS or server and keep your family memories private, together, and in your control.</p>
            <Link className="kr-primary" href={setupPath}>Set up Sunday Roll <Arrow /></Link>
          </div>
        </section>
      </main>

      <footer className="kr-public-footer kr-landing-container">
        <Link href="/" aria-label="Sunday Roll home">
          <img src="/brand/sunday-roll-wordmark.png" width="108" height="23" alt="Sunday Roll" />
        </Link>
        <span>A private home for your family’s photos and videos.</span>
        <nav aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </footer>
    </div>
  );
}
