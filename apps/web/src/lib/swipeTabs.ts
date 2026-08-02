/**
 * Svelte-Action: wischen auf dem Inhalt unter einer `CategoryTabs`-Leiste
 * blättert zum vorherigen/nächsten Reiter (Kategorie- oder Raum-Tabs teilen
 * sich dieselbe Komponente, siehe docs/architecture.md Ebene 1). Reine
 * touchstart/touchend-Distanzmessung statt touchmove-Tracking, damit
 * normales vertikales Scrollen der Produkt-/Tischliste nicht angefasst wird
 * (kein `preventDefault`, `passive: true`).
 */

interface Tab {
	id: string;
}

interface SwipeTabsParams {
	tabs: Tab[];
	activeId: string;
	onSelect: (id: string) => void;
}

const SWIPE_THRESHOLD_PX = 60;
const MAX_VERTICAL_RATIO = 0.5;

/**
 * Reine Index-Logik, getrennt von den DOM-Events, damit sie ohne
 * Touch-Event-Simulation testbar ist (die im jsdom/Playwright-Zusammenspiel
 * dieses Projekts unzuverlässig ist -- vgl. `availability.ts`s
 * Trennung von reiner Logik und DB-Zugriff).
 */
export function swipeTargetId(
	tabs: Tab[],
	activeId: string,
	deltaX: number,
	deltaY: number
): string | null {
	if (Math.abs(deltaX) < SWIPE_THRESHOLD_PX) return null;
	if (Math.abs(deltaY) > Math.abs(deltaX) * MAX_VERTICAL_RATIO) return null;

	const ids = tabs.map((tab) => tab.id);
	const index = ids.indexOf(activeId);
	if (index === -1) return null;

	const nextIndex = deltaX < 0 ? index + 1 : index - 1;
	if (nextIndex < 0 || nextIndex >= ids.length) return null;
	return ids[nextIndex];
}

export function swipeTabs(node: HTMLElement, params: SwipeTabsParams) {
	let current = params;
	let startX = 0;
	let startY = 0;
	let tracking = false;

	function onTouchStart(event: TouchEvent) {
		if (event.touches.length !== 1) {
			tracking = false;
			return;
		}
		tracking = true;
		startX = event.touches[0].clientX;
		startY = event.touches[0].clientY;
	}

	function onTouchEnd(event: TouchEvent) {
		if (!tracking) return;
		tracking = false;

		const touch = event.changedTouches[0];
		const deltaX = touch.clientX - startX;
		const deltaY = touch.clientY - startY;
		const targetId = swipeTargetId(current.tabs, current.activeId, deltaX, deltaY);
		if (targetId !== null) current.onSelect(targetId);
	}

	node.addEventListener('touchstart', onTouchStart, { passive: true });
	node.addEventListener('touchend', onTouchEnd, { passive: true });

	return {
		update(newParams: SwipeTabsParams) {
			current = newParams;
		},
		destroy() {
			node.removeEventListener('touchstart', onTouchStart);
			node.removeEventListener('touchend', onTouchEnd);
		}
	};
}
