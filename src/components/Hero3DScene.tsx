"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getReducedMotionServerSnapshot, getReducedMotionSnapshot, subscribeReducedMotion } from "@/lib/theme-store";

/**
 * Lightweight, lazy-imported Three.js ambient wireframe glass orb for the hero strip.
 * Pauses automatically when the tab is hidden or Reduced Motion is enabled, and
 * falls back gracefully to a static CSS orb if WebGL is unavailable.
 */
export function Hero3DScene({ className = "h-24 w-24" }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );

  useEffect(() => {
    if (reducedMotion || !containerRef.current) return;
    let cancelled = false;
    let rafId = 0;
    let renderer: { dispose: () => void } | null = null;
    let cleanupDom: (() => void) | null = null;

    void (async () => {
      try {
        const THREE = await import("three");
        if (cancelled || !containerRef.current) return;

        const el = containerRef.current;
        const w = Math.max(64, el.clientWidth || 96);
        const h = Math.max(64, el.clientHeight || 96);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
        camera.position.z = 3.2;

        const webgl = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
        webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        webgl.setSize(w, h);
        el.innerHTML = "";
        el.appendChild(webgl.domElement);
        renderer = webgl;

        const outerGeo = new THREE.IcosahedronGeometry(1.05, 1);
        const outerMat = new THREE.MeshBasicMaterial({
          color: 0x0284c7,
          wireframe: true,
          transparent: true,
          opacity: 0.42,
        });
        const outer = new THREE.Mesh(outerGeo, outerMat);
        scene.add(outer);

        const coreGeo = new THREE.OctahedronGeometry(0.56, 0);
        const coreMat = new THREE.MeshBasicMaterial({
          color: 0x06b6d4,
          wireframe: false,
          transparent: true,
          opacity: 0.28,
        });
        const core = new THREE.Mesh(coreGeo, coreMat);
        scene.add(core);

        const ringGeo = new THREE.TorusGeometry(1.28, 0.018, 8, 48);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0x6366f1,
          transparent: true,
          opacity: 0.35,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI / 2.6;
        scene.add(ring);

        const animate = () => {
          if (cancelled) return;
          if (!document.hidden) {
            outer.rotation.y += 0.006;
            outer.rotation.x += 0.002;
            core.rotation.y -= 0.011;
            core.rotation.z += 0.004;
            ring.rotation.z += 0.005;
            webgl.render(scene, camera);
          }
          rafId = requestAnimationFrame(animate);
        };
        animate();

        cleanupDom = () => {
          outerGeo.dispose();
          outerMat.dispose();
          coreGeo.dispose();
          coreMat.dispose();
          ringGeo.dispose();
          ringMat.dispose();
          if (webgl.domElement.parentNode === el) el.removeChild(webgl.domElement);
        };
      } catch {
        if (!cancelled) setFallback(true);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      cleanupDom?.();
      renderer?.dispose();
    };
  }, [reducedMotion]);

  if (reducedMotion || fallback) {
    return (
      <div
        aria-hidden="true"
        className={`${className} rounded-full bg-linear-to-br from-sky-400/25 via-cyan-400/15 to-indigo-400/25 border border-sky-400/30`}
      />
    );
  }

  return <div ref={containerRef} aria-hidden="true" className={className} />;
}
