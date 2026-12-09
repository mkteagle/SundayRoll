import Link from "next/link";

export default function HomePage() {
  return <div className="kx kr-public kr-landing">
    <header className="kr-public-nav"><Link href="/" aria-label="Sunday Roll home"><img src="/brand/sunday-roll-wordmark.png" width="160" height="43" alt="Sunday Roll" /></Link><nav aria-label="Main"><a href="#how-it-works">How it works</a><Link href="/docs">Self-hosting</Link><Link href="/login" className="kr-nav-signin">Sign in <span>↗</span></Link></nav></header>
    <main><section className="kr-hero"><div className="kr-hero-copy"><h1>Your whole life.<br/><em>Beautifully</em><br/>in one place.</h1><p>All the big days, little adventures, and blurry in-betweens. A private home for your photos and videos, on storage you control.</p><div className="kr-hero-actions"><Link className="kr-primary" href="/login">Open your library <span>→</span></Link><Link className="kr-secondary" href="/docs">Make Sunday Roll your own</Link>
      <a className="kr-secondary" href="https://teag.me/r/9Ltt9LRG">Download on the App Store</a></div><small>Self-hosted. Made for your people.</small></div>
      <div className="kr-memory-wall" aria-label="Example memories"><div className="kr-memory kr-memory-one"><img src="/demo/photos/family-campfire-1.jpg" alt="Family around a campfire"/><span>Some nights stay with you.</span></div><div className="kr-memory kr-memory-two"><img src="/demo/photos/mom-child-joy.jpg" alt="A mother and child laughing"/></div><div className="kr-memory kr-memory-three"><img src="/demo/photos/landscape-mountain.jpg" alt="Mountain landscape"/><span>The long way home.</span></div><div className="kr-memory kr-memory-four"><img src="/demo/photos/dog-retriever.jpg" alt="A golden retriever"/></div><span className="kr-memory-label"><img src="/brand/sunday-roll-icon.png" width="28" height="28" alt=""/> The good stuff, together.</span></div>
    </section>
    <section className="kr-features" id="how-it-works"><h2>Everything you love.<br/>A little easier to find.</h2><div className="kr-feature-grid">
      <article><h3>A home that’s yours.</h3><p>Run Sunday Roll on your own server. Connect your NAS and bring your library together without moving every original into paid cloud storage.</p><Link href="/docs">Explore self-hosting →</Link></article>
      <article><h3>Find the familiar.</h3><p>Browse people, albums, places, and dates. Search for a moment, or take the scenic route through your timeline.</p><Link href="/login">Meet your library →</Link></article>
      <article><h3>Bring your people.</h3><p>Invite family to your private library. Give everyone their own account, and connect Flickr separately for another copy of supported media.</p><Link href="/docs">See how it fits together →</Link></article>
    </div></section>
    <section className="kr-home-cta"><img src="/brand/sunday-roll-icon.png" alt="" width="56" height="56"/><h2>A place for your kind of life.</h2><p>Your own installation. Your own storage. Your own little corner of the internet.</p><Link className="kr-primary" href="/docs">Set up Sunday Roll →</Link></section></main>
    <footer className="kr-public-footer"><img src="/brand/sunday-roll-wordmark.png" width="134" height="36" alt="Sunday Roll"/><span>A home for what matters.</span><nav><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href="https://github.com/kindlingsignal/kindred">GitHub</a></nav></footer>
  </div>;
}
