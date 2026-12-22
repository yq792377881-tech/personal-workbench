import { announceIsland } from "../island/motion";
/** Only play after a confirmed save. The visual cue must never affect the write. */
export function celebrate(anchor: Element) {
  announceIsland("待办已完成");
  if (
    ["standard", "reduced"].includes(document.documentElement.dataset.motion ?? "") ||
    document.documentElement.dataset.theme !== "aurora" ||
    !window.matchMedia?.("(prefers-reduced-motion:no-preference)").matches ||
    !Element.prototype.animate
  )
    return;
  const box = anchor.getBoundingClientRect();
  const colors = ["#6b54ee", "#9a88ff", "#17b3ba", "#ff9368"];
  for (let i = 0; i < 14; i++) {
    const particle = document.createElement("i");
    particle.setAttribute("aria-hidden", "true");
    const angle = (i * Math.PI * 2) / 14;
    const length = i % 2 ? 33 : 50;
    const x = Math.cos(angle) * length;
    const y = Math.sin(angle) * length;
    Object.assign(particle.style, {
      position: "fixed",
      left: box.x + box.width / 2 + "px",
      top: box.y + box.height / 2 + "px",
      width: "5px",
      height: i % 3 ? "5px" : "9px",
      borderRadius: i % 3 ? "50%" : "2px",
      pointerEvents: "none",
      zIndex: "900",
      background: colors[i % 4],
    });
    document.body.appendChild(particle);
    const motion = particle.animate(
      [
        { opacity: 1, transform: "translate(0,0)" },
        {
          opacity: 1,
          offset: 0.42,
          transform: "translate(" + x * 0.83 + "px," + (y * 0.9 - 9) + "px) rotate(90deg)",
        },
        { opacity: 0, transform: "translate(" + x + "px," + (y + 10) + "px) rotate(205deg)" },
      ],
      { duration: 550 + i * 8, easing: "ease-out" },
    );
    motion.onfinish = motion.oncancel = () => particle.remove();
  }
}
