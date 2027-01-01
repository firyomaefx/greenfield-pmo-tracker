import { readLead } from "../src/lead-rules.ts";

const FLAG = "greenfieldPremium";
const PROFILE = "https://www.linkedin.com/in/firdausdaud-mfg";

/** A local flag only. It selects the view and protects nothing: the data is public. See public/theme.js. */
export const isPremium = (): boolean => document.documentElement.dataset["tier"] === "premium";

function startCheckout(): void {
	// Later: Stripe Checkout subscription, currency MYR, RM 0.99 per month. Do not add the Stripe SDK, keys, price id, or webhook now.
}

const find = <T extends HTMLElement>(selector: string): T => {
	const element = document.querySelector<T>(selector);
	if (!element) {
		throw new Error(`Missing ${selector}`);
	}
	return element;
};

/** The survey dialog. `onUnlock` draws the page again with the Premium content. */
export function setupUnlock(onUnlock: () => void): void {
	const dialog = find<HTMLDialogElement>("#unlock");
	const form = find<HTMLFormElement>("#lead-form");
	const error = find("#lead-error");
	const submit = find<HTMLButtonElement>("#lead-submit");
	const followed = find<HTMLInputElement>("#lead-followed");
	const sector = find<HTMLSelectElement>("#lead-sector");
	const other = find("#lead-other");
	const followLink = find<HTMLAnchorElement>("#follow-link");

	document.addEventListener("click", (event) => {
		if ((event.target as HTMLElement).closest("[data-unlock]") && !dialog.open) {
			dialog.showModal();
			dialog.scrollTop = 0;
		}
	});
	for (const button of dialog.querySelectorAll("[data-close]")) {
		button.addEventListener("click", () => dialog.close());
	}

	// The page cannot check a follow. It only makes sure that the profile was opened first.
	const allowTick = (): void => {
		followed.disabled = false;
	};
	followLink.href = PROFILE;
	followLink.textContent = PROFILE;
	followLink.addEventListener("click", allowTick);
	followLink.addEventListener("auxclick", allowTick);
	find("#follow").addEventListener("click", () => {
		const tab = window.open(PROFILE, "_blank");
		if (tab) {
			tab.opener = null;
			allowTick();
		} else {
			find("#follow-blocked").hidden = false;
			followLink.focus();
		}
	});

	const showOther = (): void => {
		other.hidden = sector.value !== "Other";
	};
	sector.addEventListener("input", showOther);

	const clearError = (): void => {
		error.hidden = true;
		for (const field of form.querySelectorAll("[aria-invalid]")) {
			field.removeAttribute("aria-invalid");
			field.removeAttribute("aria-describedby");
		}
	};
	const showError = (message: string, name?: string): void => {
		error.textContent = message;
		error.hidden = false;
		const field = name ? form.querySelector<HTMLInputElement>(`[name="${name}"]`) : null;
		field?.setAttribute("aria-invalid", "true");
		field?.setAttribute("aria-describedby", "lead-error");
		// A disabled box cannot take the focus. The follow button is the next step then.
		(field?.disabled ? find("#follow") : (field ?? error)).focus();
	};

	form.addEventListener("submit", (event) => {
		event.preventDefault();
		void send();
	});
	async function send(): Promise<void> {
		if (submit.disabled) {
			return;
		}
		clearError();
		const body = new FormData(form);
		const check = readLead(body);
		if (!check.ok) {
			return showError(check.message, check.field);
		}
		submit.disabled = true;
		submit.textContent = "Sending…";
		try {
			const response = await fetch("/api/leads", { method: "POST", body });
			const answer = (await response.json()) as { ok: boolean; field?: string; message?: string };
			if (!response.ok || !answer.ok) {
				return showError(answer.message ?? "The survey was not saved. Try again.", answer.field);
			}
		} catch {
			return showError("The survey was not sent. Check your connection, then try again.");
		} finally {
			submit.disabled = false;
			submit.textContent = "Unlock Premium";
		}
		// The answers and the file do not stay in the page.
		form.reset();
		followed.disabled = true;
		showOther();
		document.documentElement.dataset["tier"] = "premium";
		try {
			localStorage.setItem(FLAG, "1");
		} catch {
			// Storage is blocked. Premium then lasts for this visit only.
		}
		find("#unlock-offer").hidden = true;
		find("#unlock-done").hidden = false;
		dialog.scrollTop = 0;
		find("#unlock-done h2").focus();
		onUnlock();
	}

	find("#pay").addEventListener("click", () => {
		find("#pay-note").textContent = "Paid checkout is not open yet. Stripe will be added later.";
		startCheckout();
	});
}
