"use client";

import { Nav } from "./Nav";
import { Hero3D } from "./Hero3D";
import { TickerMarquee } from "./TickerMarquee";
import { Features } from "./Features";
import { Transparency } from "./Transparency";
import { Strategies } from "./Strategies";
import { HowItWorks } from "./HowItWorks";
import { CtaSection } from "./CtaSection";
import { Footer } from "./Footer";

export function Landing() {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Nav />
      <main className="flex-1">
        <Hero3D />
        <TickerMarquee />
        <Features />
        <Transparency />
        <Strategies />
        <HowItWorks />
        <CtaSection />
      </main>
      <Footer />
    </div>
  );
}
