/*
 * Overlay scroll position. One thumb serves whichever area is scrolling: it appears while
 * scrolling or when the pointer nears the right edge, can be dragged, and takes no layout
 * space. The native scrollbars are hidden in fields-scroll.css.
 */
const EDGE = 14,
	HIDE_MS = 900,
	MIN_THUMB = 28;

export function installScrollThumb() {
	const thumb = document.createElement("div");
	thumb.className = "scroll-thumb";
	thumb.setAttribute("aria-hidden", "true");
	const root = document.scrollingElement;
	let area = null,
		timer = 0,
		drag = null,
		pointer = null,
		frame = 0;

	const box = (el) => {
		if (el === root) return { top: 0, right: innerWidth, height: innerHeight };
		const r = el.getBoundingClientRect();
		return { top: r.top, right: r.right, height: r.height };
	};
	const scrollable = (el) => {
		if (el.scrollHeight - el.clientHeight < 2) return false;
		const { overflowY } = getComputedStyle(el);
		// The page itself scrolls unless a dialog has locked it.
		return el === root
			? overflowY !== "hidden" && getComputedStyle(document.body).overflowY !== "hidden"
			: overflowY === "auto" || overflowY === "scroll";
	};
	const hide = () => {
		if (!drag) thumb.classList.remove("on");
	};
	function show(el) {
		area = el;
		// A native modal makes everything outside it inert, so the thumb moves inside.
		const host = el.closest("dialog") || document.body;
		if (thumb.parentNode !== host) host.append(thumb);
		const b = box(el),
			height = Math.max(MIN_THUMB, (b.height * el.clientHeight) / el.scrollHeight - 4),
			progress = el.scrollTop / (el.scrollHeight - el.clientHeight);
		thumb.style.height = height + "px";
		thumb.style.left = b.right - 12 + "px";
		thumb.style.top = b.top + 2 + progress * (b.height - height - 4) + "px";
		thumb.classList.add("on");
		clearTimeout(timer);
		timer = setTimeout(hide, HIDE_MS);
	}

	document.addEventListener(
		"scroll",
		(e) => {
			const el = e.target === document ? root : e.target;
			if (scrollable(el)) show(el);
		},
		{ capture: true, passive: true },
	);
	document.addEventListener(
		"pointermove",
		(e) => {
			pointer = e;
			frame ||= requestAnimationFrame(() => {
				frame = 0;
				if (drag) return;
				if (pointer.target === thumb) return area?.isConnected && show(area);
				for (let el = pointer.target; el instanceof Element; el = el.parentElement) {
					if (!scrollable(el)) continue;
					const gap = box(el).right - pointer.clientX;
					if (gap >= 0 && gap <= EDGE) show(el);
					return;
				}
			});
		},
		{ passive: true },
	);
	thumb.addEventListener("pointerdown", (e) => {
		// Otherwise an open dialog treats the press as a click outside and closes.
		e.stopPropagation();
		e.preventDefault();
		drag = { y: e.clientY, top: area.scrollTop };
		thumb.setPointerCapture(e.pointerId);
		thumb.classList.add("drag");
	});
	thumb.addEventListener("pointermove", (e) => {
		if (!drag) return;
		const track = box(area).height - thumb.offsetHeight - 4;
		area.scrollTop = drag.top + ((e.clientY - drag.y) * (area.scrollHeight - area.clientHeight)) / track;
	});
	const release = () => {
		drag = null;
		thumb.classList.remove("drag");
		timer = setTimeout(hide, HIDE_MS);
	};
	thumb.addEventListener("pointerup", release);
	thumb.addEventListener("pointercancel", release);
}
