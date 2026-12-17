(function () {
  const hero = document.querySelector("[data-nust-hero]");
  if (!hero) return;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(pointer: fine)").matches;
  if (reduceMotion || !finePointer) return;

  let frame = null;
  let pointerX = 50;
  let pointerY = 42;

  const update = () => {
    hero.style.setProperty("--nust-pointer-x", `${pointerX}%`);
    hero.style.setProperty("--nust-pointer-y", `${pointerY}%`);
    hero.style.setProperty("--nust-tilt-x", `${(pointerY - 50) * -0.035}deg`);
    hero.style.setProperty("--nust-tilt-y", `${(pointerX - 50) * 0.045}deg`);
    frame = null;
  };

  hero.addEventListener("pointermove", (event) => {
    const bounds = hero.getBoundingClientRect();
    pointerX = Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100));
    pointerY = Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100));
    if (frame === null) frame = window.requestAnimationFrame(update);
  }, { passive: true });

  hero.addEventListener("pointerleave", () => {
    pointerX = 50;
    pointerY = 42;
    if (frame === null) frame = window.requestAnimationFrame(update);
  }, { passive: true });
})();
