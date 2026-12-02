(() => {
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const canHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const body = document.body;
    const canvas = document.getElementById("terrain");
    const pilotButton = document.getElementById("autopilot");
    const pilotState = document.getElementById("pilot-state");
    const hint = document.getElementById("hint");
    const routeFill = document.getElementById("route-fill");
    const stops = [...document.querySelectorAll(".stop")];

    // Marching squares; corner bits: top-left 8, top-right 4, bottom-right 2, bottom-left 1. Edges: 0 top, 1 right, 2 bottom, 3 left.
    const SEGMENTS = [[], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 2], [0, 1]], [[0, 2]], [[3, 0]], [[3, 0]], [[0, 2]], [[3, 0], [2, 1]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], []];

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const dog = document.getElementById("dog");
    const dogTrack = document.getElementById("dog-track");
    const dogStopsBeside = document.querySelector("#utanfor .big");

    drawTerrain();
    layoutDogTrack();
    let resizeTimer = 0;
    addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            drawTerrain();
            layoutDogTrack();
        }, 200);
    });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawTerrain);

    if (!window.gsap || !window.ScrollTrigger || !window.ScrollToPlugin) {
        pilotButton.hidden = true;
        return;
    }

    gsap.registerPlugin(ScrollTrigger, ScrollToPlugin);
    ScrollTrigger.addEventListener("refreshInit", layoutDogTrack);

    if (!reduceMotion) {
        const tilt = gsap.quickTo(dog, "rotation", { duration: 0.5, ease: "power3.out" });
        const lift = gsap.quickTo(dog, "y", { duration: 0.5, ease: "power3.out" });
        ScrollTrigger.create({
            start: 0,
            end: "max",
            onUpdate: (self) => {
                const velocity = self.getVelocity();
                tilt(clamp(velocity / 250, -10, 10));
                lift(Math.abs(velocity) > 40 ? -8 : 0);
            },
        });
        ScrollTrigger.addEventListener("scrollEnd", () => {
            tilt(0);
            lift(0);
        });
    }

    ScrollTrigger.create({
        start: 0,
        end: "max",
        onUpdate: (self) => {
            routeFill.style.transform = `scaleX(${self.progress})`;
        },
    });

    if (!reduceMotion) {
        gsap.to(canvas, {
            y: () => -innerHeight * 0.1,
            ease: "none",
            scrollTrigger: { start: 0, end: "max", scrub: true, invalidateOnRefresh: true },
        });

        gsap.utils.toArray(".reveal").forEach((el) => {
            gsap.from(el, {
                opacity: 0,
                y: 24,
                duration: 0.9,
                ease: "power3.out",
                clearProps: "opacity,transform",
                scrollTrigger: { trigger: el, start: "top 88%", once: true },
            });
        });
    }

    let pilotOn = false;
    let paused = false;
    let current = -1;
    let scrollTween = null;
    let dwellFrame = 0;
    let dwellElapsed = 0;
    let dwellTarget = 0;
    let lastFrame = 0;
    let visitorTookOver = false;
    let hintTimer = 0;

    const DOG_NAPS_AFTER_MS = 6000;
    let napTimer = 0;
    let fetching = false;
    // Otto only naps when the visitor has stopped; while the autopilot drives or he is fetching he stays awake.
    function wakeDog() {
        body.classList.remove("dog-asleep");
        clearTimeout(napTimer);
        if (!pilotOn && !fetching) napTimer = setTimeout(() => body.classList.add("dog-asleep"), DOG_NAPS_AFTER_MS);
    }
    ScrollTrigger.create({ start: 0, end: "max", onUpdate: wakeDog });
    wakeDog();

    function showHint(text, ms) {
        hint.textContent = text;
        hint.classList.add("show");
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => hint.classList.remove("show"), ms);
    }

    function dwellFor(el) {
        if (el.dataset.dwell) return Number(el.dataset.dwell);
        const words = el.textContent.trim().split(/\s+/).length;
        return clamp(1400 + words * 240, 2600, 8000);
    }

    function targetY(el) {
        const rect = el.getBoundingClientRect();
        const top = rect.top + scrollY;
        const offset = Math.max(innerHeight * 0.18, (innerHeight - rect.height) / 2);
        return clamp(top - offset, 0, ScrollTrigger.maxScroll(window));
    }

    function setActive(index) {
        stops.forEach((el, i) => el.classList.toggle("active", i === index));
    }

    function setPaused(value) {
        paused = value;
        body.classList.toggle("paused", value);
        if (pilotOn) pilotState.textContent = value ? "paus" : "på";
        if (value && pilotOn) {
            clearTimeout(napTimer);
            body.classList.add("dog-asleep");
        } else {
            wakeDog();
        }
    }

    function setPilot(on) {
        pilotOn = on;
        pilotButton.setAttribute("aria-pressed", String(on));
        pilotState.textContent = on ? "på" : "av";
        body.classList.toggle("piloting", on);
        wakeDog();
        if (!on) {
            if (scrollTween) scrollTween.kill();
            cancelAnimationFrame(dwellFrame);
            setPaused(false);
            setActive(-1);
        }
    }

    function firstStopAhead() {
        const line = innerHeight * 0.15;
        const index = stops.findIndex((el) => el.getBoundingClientRect().bottom > line);
        return index === -1 ? 0 : index;
    }

    function goTo(index) {
        if (!pilotOn) return;
        if (index >= stops.length) {
            setPilot(false);
            showHint("Framme. Autopiloten är av.", 3000);
            return;
        }
        current = index;
        setActive(index);
        const y = targetY(stops[index]);
        const distance = Math.abs(y - scrollY);
        scrollTween = gsap.to(window, {
            scrollTo: { y, autoKill: false },
            duration: reduceMotion ? 0 : clamp(distance / 900, 0.8, 1.8),
            ease: "power2.inOut",
            onComplete: startDwell,
        });
    }

    function startDwell() {
        dwellElapsed = 0;
        dwellTarget = dwellFor(stops[current]);
        lastFrame = 0;
        cancelAnimationFrame(dwellFrame);
        dwellFrame = requestAnimationFrame(dwellTick);
    }

    function dwellTick(now) {
        if (!pilotOn) return;
        const delta = lastFrame ? now - lastFrame : 0;
        lastFrame = now;
        if (!paused) dwellElapsed += delta;
        if (dwellElapsed >= dwellTarget) {
            goTo(current + 1);
            return;
        }
        dwellFrame = requestAnimationFrame(dwellTick);
    }

    function startPilot() {
        setPilot(true);
        const atBottom = scrollY >= ScrollTrigger.maxScroll(window) - 4;
        goTo(atBottom ? 0 : firstStopAhead());
    }

    function takeOver(event) {
        if (event.target instanceof Element && event.target.closest(".hud")) return;
        visitorTookOver = true;
        if (!pilotOn) return;
        setPilot(false);
        showHint("Du har tagit över. Slå på autopiloten när du vill.", 2600);
    }

    const navigationKeys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
    addEventListener("wheel", takeOver, { passive: true });
    addEventListener("touchstart", takeOver, { passive: true });
    addEventListener("keydown", (event) => {
        if (navigationKeys.includes(event.key)) takeOver(event);
    });

    pilotButton.addEventListener("click", () => {
        if (pilotOn) {
            setPilot(false);
        } else {
            startPilot();
            showHint(canHover ? "Hovra över texten för att pausa." : "Rör skärmen för att ta över.", 2600);
        }
    });

    if (canHover) {
        stops.forEach((el) => {
            el.addEventListener("mouseenter", () => {
                if (pilotOn && el.classList.contains("active")) setPaused(true);
            });
            el.addEventListener("mouseleave", () => {
                if (pilotOn) setPaused(false);
            });
        });
    }

    setupFetchGame();
    setupPetting();

    function setupPetting() {
        const PETTED_MS = 1800;
        const MAX_HEARTS = 36;
        let liveHearts = 0;

        function spawnHearts(figure) {
            const rect = figure.getBoundingClientRect();
            const originX = rect.left + rect.width / 2;
            const originY = rect.top + rect.height * 0.25;
            for (let i = 0; i < 6 && liveHearts < MAX_HEARTS; i++) {
                const heart = document.createElement("span");
                heart.className = i % 3 === 0 ? "heart light" : "heart";
                const size = 12 + Math.random() * 16;
                heart.style.width = `${size}px`;
                heart.style.height = `${size}px`;
                const x = originX - size / 2 + (Math.random() - 0.5) * rect.width * 0.5;
                const y = originY - size / 2;
                const drift = (Math.random() - 0.5) * 90;
                const rise = 90 + Math.random() * 80;
                const tilt = (Math.random() - 0.5) * 40;
                body.appendChild(heart);
                liveHearts++;
                const animation = heart.animate(
                    [
                        { transform: `translate(${x}px, ${y}px) scale(0.3) rotate(${-tilt}deg)`, opacity: 0 },
                        { transform: `translate(${x + drift * 0.2}px, ${y - 24}px) scale(1.1) rotate(0deg)`, opacity: 1, offset: 0.18 },
                        { transform: `translate(${x + drift}px, ${y - rise}px) scale(0.85) rotate(${tilt}deg)`, opacity: 0 },
                    ],
                    { duration: 1100 + Math.random() * 700, delay: i * 70, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", fill: "both" }
                );
                animation.onfinish = () => {
                    heart.remove();
                    liveHearts--;
                };
            }
        }

        function nuzzle(figure) {
            figure.querySelectorAll("img").forEach((img) =>
                img.animate([{ transform: "scale(1)" }, { transform: "scale(1.1)" }, { transform: "scale(1)" }], { duration: 450, easing: "ease-out" })
            );
        }

        document.querySelectorAll('.dog-wrap .dog[role="button"]').forEach((figure) => {
            let pettedTimer = 0;
            const pet = () => {
                if (fetching) return;
                clearTimeout(napTimer);
                body.classList.remove("dog-asleep");
                figure.classList.add("is-petted");
                clearTimeout(pettedTimer);
                pettedTimer = setTimeout(() => {
                    figure.classList.remove("is-petted");
                    wakeDog();
                }, PETTED_MS);
                if (!reduceMotion) {
                    nuzzle(figure);
                    spawnHearts(figure);
                }
            };
            figure.addEventListener("click", pet);
            figure.addEventListener("keydown", (event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                pet();
            });
        });
    }

    if (!reduceMotion && !location.hash) {
        setTimeout(() => {
            if (visitorTookOver || scrollY > 10) return;
            startPilot();
            showHint(
                canHover
                    ? "Autopiloten kör. Scrolla för att ta över, hovra över texten för att pausa."
                    : "Autopiloten kör. Rör skärmen för att ta över.",
                5200
            );
        }, 1800);
    }

    function setupFetchGame() {
        if (reduceMotion) return;

        const fx = document.getElementById("fx");
        const fxCtx = fx.getContext("2d");
        const GRAVITY = 2600;
        const BONE_HALF = 20;
        const ripples = [];
        let fxRunning = false;

        const sizeFx = () => {
            const dpr = Math.min(2, devicePixelRatio || 1);
            fx.width = Math.round(innerWidth * dpr);
            fx.height = Math.round(innerHeight * dpr);
            fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        sizeFx();
        addEventListener("resize", sizeFx);

        const groundY = () => innerHeight - 56;
        // The Phosphor bone glyph is drawn diagonally; 45° lays it flat, 35° is how it rests next to Otto.
        const BONE_FLAT_ANGLE = 45;
        const BONE_REST_ANGLE = 35;
        const RUNNING_FACE = "assets/hund-springer.jpg";
        const preloadRunningFace = () => { new Image().src = RUNNING_FACE; };
        if ("requestIdleCallback" in window) requestIdleCallback(preloadRunningFace, { timeout: 4000 });
        else setTimeout(preloadRunningFace, 2500);
        // Drawn running to the right; a trot moves diagonal pairs together, so near-front and far-back share a phase.
        const leg = (classes, hipX) => `
            <g class="leg ${classes}" style="transform-origin: ${hipX}px 2px">
                <line x1="${hipX}" y1="2" x2="${hipX}" y2="24"/>
                <g class="shin" style="transform-origin: ${hipX}px 24px">
                    <line x1="${hipX}" y1="24" x2="${hipX}" y2="45"/>
                    <line x1="${hipX}" y1="45" x2="${hipX + 8}" y2="45"/>
                </g>
            </g>`;
        const LEGS_SVG = `<svg class="legs" viewBox="0 0 80 50" aria-hidden="true">${leg("far phase-b", 18)}${leg("far phase-a", 52)}${leg("phase-a", 25)}${leg("phase-b", 59)}</svg>`;

        function addRipple(x, y, strength) {
            ripples.push({
                x,
                y,
                strength,
                start: performance.now(),
                seed: Math.random() * 10,
                dust: Array.from({ length: 8 }, () => ({ angle: -Math.PI * Math.random(), speed: 70 + Math.random() * 170 })),
            });
            if (!fxRunning) {
                fxRunning = true;
                requestAnimationFrame(drawFx);
            }
        }

        // Landing rings are squashed ellipses so they read as contour lines spreading over the ground plane.
        function drawFx(now) {
            fxCtx.clearRect(0, 0, innerWidth, innerHeight);
            const rgb = getComputedStyle(document.documentElement).getPropertyValue("--terrain").trim();
            for (let i = ripples.length - 1; i >= 0; i--) {
                const ripple = ripples[i];
                const t = (now - ripple.start) / 1500;
                if (t >= 1) {
                    ripples.splice(i, 1);
                    continue;
                }
                for (let ring = 0; ring < 4; ring++) {
                    const local = t - ring * 0.12;
                    if (local <= 0) continue;
                    const radius = 12 + local * 160 * ripple.strength;
                    fxCtx.strokeStyle = `rgba(${rgb}, ${(1 - local) * 0.8})`;
                    fxCtx.lineWidth = ring === 0 ? 1.6 : 1;
                    fxCtx.beginPath();
                    for (let s = 0; s <= 72; s++) {
                        const theta = (s / 72) * Math.PI * 2;
                        const wobble = 1 + 0.09 * Math.sin(3 * theta + ripple.seed + ring) + 0.05 * Math.sin(5 * theta + ripple.seed * 2);
                        const px = ripple.x + Math.cos(theta) * radius * wobble;
                        const py = ripple.y + Math.sin(theta) * radius * wobble * 0.42;
                        if (s === 0) fxCtx.moveTo(px, py);
                        else fxCtx.lineTo(px, py);
                    }
                    fxCtx.stroke();
                }
                const dustT = Math.min(1, t * 1.6);
                fxCtx.fillStyle = `rgba(${rgb}, ${(1 - dustT) * 0.7})`;
                for (const grain of ripple.dust) {
                    const dx = Math.cos(grain.angle) * grain.speed * dustT;
                    const dy = Math.sin(grain.angle) * grain.speed * dustT * 0.9 + 260 * dustT * dustT;
                    fxCtx.beginPath();
                    fxCtx.arc(ripple.x + dx, ripple.y + dy - 6, 1.8, 0, Math.PI * 2);
                    fxCtx.fill();
                }
            }
            if (ripples.length) {
                requestAnimationFrame(drawFx);
            } else {
                fxRunning = false;
                fxCtx.clearRect(0, 0, innerWidth, innerHeight);
            }
        }

        function makeFlyingBone() {
            const el = document.createElement("div");
            el.className = "flying-bone";
            el.innerHTML = '<span class="bone-icon"></span>';
            body.appendChild(el);
            return el;
        }

        function place(el, x, y, rotation) {
            el.style.transform = `translate(${x - BONE_HALF}px, ${y - BONE_HALF}px) rotate(${rotation}deg)`;
        }

        function centerOf(el) {
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }

        function tossVelocity(x) {
            const direction = x > innerWidth / 2 ? -1 : 1;
            return { vx: direction * (500 + Math.random() * 450), vy: -(950 + Math.random() * 350) };
        }

        function throwBone(el, x, y, vx, vy, onSettle) {
            let rotation = BONE_REST_ANGLE;
            let spin = vx * 0.6;
            let last = 0;
            const step = (now) => {
                const dt = last ? Math.min(0.033, (now - last) / 1000) : 0;
                last = now;
                vy += GRAVITY * dt;
                x += vx * dt;
                y += vy * dt;
                rotation += spin * dt;
                if (x < 24) { x = 24; vx = Math.abs(vx) * 0.5; }
                if (x > innerWidth - 24) { x = innerWidth - 24; vx = -Math.abs(vx) * 0.5; }
                if (y < -400) y = -400;
                const ground = groundY();
                if (y >= ground) {
                    y = ground;
                    if (vy > 140) {
                        addRipple(x, ground + 14, clamp(vy / 1400, 0.6, 1.4));
                        vy = -vy * 0.32;
                        vx *= 0.72;
                        spin *= 0.6;
                    } else {
                        vy = 0;
                        vx -= vx * Math.min(1, dt * 5);
                        spin -= spin * Math.min(1, dt * 6);
                    }
                }
                place(el, x, y, rotation);
                if (vy === 0 && Math.abs(vx) < 12) {
                    const settle = { r: rotation };
                    gsap.to(settle, {
                        r: Math.round((rotation - BONE_FLAT_ANGLE) / 180) * 180 + BONE_FLAT_ANGLE,
                        duration: 0.25,
                        onUpdate: () => place(el, x, y, settle.r),
                        onComplete: () => onSettle(x, y),
                    });
                    return;
                }
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        }

        function startFetch() {
            fetching = true;
            clearTimeout(napTimer);
            body.classList.remove("dog-asleep");
            if (pilotOn) setPilot(false);
            showHint("Hämta, Otto!", 1600);
        }

        document.querySelectorAll(".dog-wrap").forEach((wrap) => {
            const figure = wrap.querySelector(".dog");
            const bone = wrap.querySelector(".bone");
            const boneIcon = bone.querySelector(".bone-icon");
            let busy = false;
            let drag = null;

            function launch(fly, x, y, vx, vy) {
                busy = true;
                throwBone(fly, x, y, vx, vy, (lx, ly) => fetchBack(fly, lx, ly));
            }

            bone.addEventListener("pointerdown", (event) => {
                if (busy) return;
                event.preventDefault();
                bone.setPointerCapture(event.pointerId);
                startFetch();
                const c = centerOf(boneIcon);
                const fly = makeFlyingBone();
                place(fly, c.x, c.y, BONE_REST_ANGLE);
                bone.classList.add("away");
                drag = {
                    id: event.pointerId,
                    fly,
                    x: c.x,
                    y: c.y,
                    offsetX: event.clientX - c.x,
                    offsetY: event.clientY - c.y,
                    startX: event.clientX,
                    startY: event.clientY,
                    moved: false,
                    samples: [{ x: event.clientX, y: event.clientY, t: performance.now() }],
                };
            });

            bone.addEventListener("pointermove", (event) => {
                if (!drag || event.pointerId !== drag.id) return;
                drag.x = event.clientX - drag.offsetX;
                drag.y = event.clientY - drag.offsetY;
                if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) drag.moved = true;
                drag.samples.push({ x: event.clientX, y: event.clientY, t: performance.now() });
                if (drag.samples.length > 6) drag.samples.shift();
                place(drag.fly, drag.x, drag.y, BONE_REST_ANGLE);
            });

            const release = (event) => {
                if (!drag || event.pointerId !== drag.id) return;
                const d = drag;
                drag = null;
                let { vx, vy } = tossVelocity(d.x);
                if (d.moved) {
                    const first = d.samples[0];
                    const lastSample = d.samples[d.samples.length - 1];
                    const seconds = Math.max(16, lastSample.t - first.t) / 1000;
                    const fx2 = (lastSample.x - first.x) / seconds;
                    const fy2 = (lastSample.y - first.y) / seconds;
                    const speed = Math.hypot(fx2, fy2);
                    if (speed >= 200) {
                        const scale = Math.min(1, 2600 / speed);
                        vx = fx2 * scale;
                        vy = fy2 * scale;
                    }
                }
                launch(d.fly, d.x, d.y, vx, vy);
            };
            bone.addEventListener("pointerup", release);
            bone.addEventListener("pointercancel", release);

            bone.addEventListener("keydown", (event) => {
                if ((event.key !== "Enter" && event.key !== " ") || busy) return;
                event.preventDefault();
                startFetch();
                const c = centerOf(boneIcon);
                const fly = makeFlyingBone();
                place(fly, c.x, c.y, BONE_REST_ANGLE);
                bone.classList.add("away");
                const { vx, vy } = tossVelocity(c.x);
                launch(fly, c.x, c.y, vx, vy);
            });

            function fetchBack(fly, boneX, boneY) {
                const home = figure.getBoundingClientRect();
                const startX = home.left + home.width / 2;
                const startY = home.top + home.height / 2;
                const actor = document.createElement("div");
                actor.className = "dog-actor";
                Object.assign(actor.style, {
                    left: `${home.left}px`,
                    top: `${home.top}px`,
                    width: `${home.width}px`,
                    height: `${home.height}px`,
                });
                const runner = figure.cloneNode(true);
                runner.removeAttribute("id");
                runner.removeAttribute("role");
                runner.removeAttribute("tabindex");
                runner.classList.remove("is-petted");
                runner.style.transform = "none";
                runner.querySelector(".awake").src = RUNNING_FACE;
                actor.appendChild(runner);
                const legsWrap = document.createElement("div");
                legsWrap.className = "legs-wrap";
                legsWrap.innerHTML = LEGS_SVG;
                actor.appendChild(legsWrap);
                const legs = legsWrap.firstElementChild;
                gsap.set(legsWrap, { scaleY: 0 });
                body.appendChild(actor);
                figure.style.visibility = "hidden";

                const legsHeight = home.height * 0.4;
                const targetX = boneX - startX;
                const targetY = boneY - legsHeight - home.height / 2 + 6 - startY;
                const runTime = clamp(Math.hypot(targetX, targetY) / 1100, 0.45, 1.4);
                const hops = Math.max(1, Math.round(runTime / 0.13));
                const face = (toRight) => actor.classList.toggle("face-right", toRight);
                const run = (on) => legs.classList.toggle("running", on);
                const homeOffset = () => {
                    const now = figure.getBoundingClientRect();
                    return { x: now.left - home.left, y: now.top - home.top };
                };

                gsap.timeline()
                    .to(runner, { y: -16, duration: 0.14, yoyo: true, repeat: 1, ease: "power2.out" })
                    .call(() => face(targetX > 0))
                    .to(legsWrap, { scaleY: 1, duration: 0.16, ease: "back.out(3)" })
                    .call(() => run(true))
                    .to(actor, { x: targetX, y: targetY, duration: runTime, ease: "power1.inOut" })
                    .to(runner, { y: -10, duration: 0.13, yoyo: true, repeat: hops, ease: "sine.out" }, "<")
                    .call(() => {
                        run(false);
                        fly.remove();
                        const carried = document.createElement("div");
                        carried.className = "carried";
                        carried.innerHTML = '<span class="bone-icon"></span>';
                        actor.appendChild(carried);
                        face(homeOffset().x > targetX);
                    })
                    .to(runner, { rotation: -8, duration: 0.1, yoyo: true, repeat: 1 })
                    .call(() => run(true))
                    .to(actor, { x: () => homeOffset().x, y: () => homeOffset().y, duration: runTime, ease: "power1.inOut" })
                    .to(runner, { y: -10, duration: 0.13, yoyo: true, repeat: hops, ease: "sine.out" }, "<")
                    .call(() => run(false))
                    .to(legsWrap, { scaleY: 0, duration: 0.14, ease: "power2.in" })
                    .call(() => {
                        const carried = actor.querySelector(".carried");
                        const from = centerOf(carried);
                        carried.remove();
                        const drop = makeFlyingBone();
                        const to = centerOf(boneIcon);
                        const p = { x: from.x, y: from.y, r: BONE_FLAT_ANGLE };
                        place(drop, p.x, p.y, p.r);
                        gsap.to(p, {
                            x: to.x,
                            y: to.y,
                            r: BONE_REST_ANGLE,
                            duration: 0.35,
                            ease: "power2.in",
                            onUpdate: () => place(drop, p.x, p.y, p.r),
                            onComplete: () => {
                                drop.remove();
                                bone.classList.remove("away");
                            },
                        });
                        actor.remove();
                        figure.style.visibility = "";
                        gsap.to(figure, {
                            keyframes: [{ rotation: -9 }, { rotation: 9 }, { rotation: -5 }, { rotation: 0 }],
                            duration: 0.5,
                        });
                    })
                    .call(() => {
                        busy = false;
                        fetching = false;
                        wakeDog();
                    }, null, "+=0.4");
            }
        });
    }

    // The track starts one screen down and ends level with the "Utanför jobbet" text, so the sticky dog sits down there.
    function layoutDogTrack() {
        const start = innerHeight;
        const end = dogStopsBeside.offsetTop + dogStopsBeside.offsetHeight;
        dogTrack.style.top = `${start}px`;
        dogTrack.style.height = `${Math.max(0, end - start)}px`;
    }

    function drawTerrain() {
        const dpr = Math.min(2, devicePixelRatio || 1);
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const css = getComputedStyle(document.documentElement);
        const rgb = css.getPropertyValue("--terrain").trim();
        const alpha = parseFloat(css.getPropertyValue("--terrain-alpha")) || 0.15;

        const noise = valueNoise(7);
        const cell = 12;
        const cols = Math.ceil(width / cell) + 1;
        const rows = Math.ceil(height / cell) + 1;
        const field = new Float32Array(cols * rows);
        for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
                field[j * cols + i] = noise(i * cell * 0.0032, j * cell * 0.0032);
            }
        }

        let level = 0;
        for (let t = 0.12; t < 0.9; t += 0.055, level++) {
            const major = level % 4 === 0;
            ctx.strokeStyle = `rgba(${rgb}, ${major ? alpha * 1.9 : alpha})`;
            ctx.lineWidth = major ? 1.2 : 0.8;
            ctx.beginPath();
            contour(field, cols, rows, cell, t, ctx);
            ctx.stroke();
        }
    }

    function valueNoise(seed) {
        let state = seed >>> 0;
        const random = () => {
            state = (state + 0x6d2b79f5) >>> 0;
            let x = state;
            x = Math.imul(x ^ (x >>> 15), x | 1);
            x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
            return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
        };
        const size = 256;
        const lattice = Float32Array.from({ length: size * size }, random);
        const at = (x, y) => lattice[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
        const smooth = (v) => v * v * (3 - 2 * v);
        const sample = (x, y) => {
            const x0 = Math.floor(x);
            const y0 = Math.floor(y);
            const sx = smooth(x - x0);
            const sy = smooth(y - y0);
            const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
            const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
            return top + (bottom - top) * sy;
        };
        return (x, y) => {
            let sum = 0;
            let amplitude = 0.55;
            let frequency = 1;
            let total = 0;
            for (let octave = 0; octave < 4; octave++) {
                sum += sample(x * frequency, y * frequency) * amplitude;
                total += amplitude;
                amplitude *= 0.5;
                frequency *= 2.03;
            }
            return sum / total;
        };
    }

    function contour(field, cols, rows, cell, t, ctx) {
        const lerp = (a, b) => (t - a) / (b - a || 1e-6);
        for (let j = 0; j < rows - 1; j++) {
            for (let i = 0; i < cols - 1; i++) {
                const a = field[j * cols + i];
                const b = field[j * cols + i + 1];
                const c = field[(j + 1) * cols + i + 1];
                const d = field[(j + 1) * cols + i];
                const index = (a > t ? 8 : 0) | (b > t ? 4 : 0) | (c > t ? 2 : 0) | (d > t ? 1 : 0);
                const segments = SEGMENTS[index];
                if (!segments.length) continue;
                const x = i * cell;
                const y = j * cell;
                const point = (edge) => {
                    if (edge === 0) return [x + cell * lerp(a, b), y];
                    if (edge === 1) return [x + cell, y + cell * lerp(b, c)];
                    if (edge === 2) return [x + cell * lerp(d, c), y + cell];
                    return [x, y + cell * lerp(a, d)];
                };
                for (const [from, to] of segments) {
                    const p = point(from);
                    const q = point(to);
                    ctx.moveTo(p[0], p[1]);
                    ctx.lineTo(q[0], q[1]);
                }
            }
        }
    }
})();
