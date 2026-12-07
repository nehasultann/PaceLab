import type { Metadata } from "next";
import Intro from "@/components/Intro";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pace Lab · race pace analysis",
  description: "Find the real race pace in Formula 1: replay and compare laps, compare regulation eras, and predict race pace from practice.",
};

// Runs before the first paint: if the intro is going to play (first visit this session, or ?intro=1,
// and no reduced motion), mark <html> so the page stays hidden until the intro covers it.
const introCheck = `try{var f=/[?&]intro=1/.test(location.search),r=matchMedia("(prefers-reduced-motion: reduce)").matches,s=sessionStorage.getItem("pacelab.intro");if(f||(!s&&!r))document.documentElement.classList.add("intro-pending")}catch(e){}`;

// Reports failed scripts/stylesheets and uncaught errors to the API log (local diagnosis only).
// If the app hasn't started 10 s after load, that is reported too.
const errorReporter = `(function(){var sent=0;function send(kind,msg){if(sent++>20)return;try{navigator.sendBeacon("/api/client-log",new Blob([JSON.stringify({kind:kind,msg:String(msg).slice(0,500),url:location.href})],{type:"application/json"}))}catch(e){}}
addEventListener("error",function(e){var t=e.target;if(t&&t!==window&&(t.src||t.href)){send("resource",(t.tagName||"")+" failed: "+(t.src||t.href))}else{send("error",(e.message||"")+" @ "+(e.filename||"")+":"+(e.lineno||""))}},true);
addEventListener("unhandledrejection",function(e){send("rejection",e.reason&&(e.reason.stack||e.reason.message)||e.reason)});
addEventListener("load",function(){setTimeout(function(){if(!window.__pacelabStarted)send("not-started","app did not start within 10 s; "+navigator.userAgent)},10000)})})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: introCheck }} />
        <script dangerouslySetInnerHTML={{ __html: errorReporter }} />
      </head>
      <body>
        <Intro />
        {children}
      </body>
    </html>
  );
}
