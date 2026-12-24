/**
 * Scenario: a session started in Chat is named by OMP once its first reply ends. The Sessions row and the editor tab change from the
 * first message to the generated title, the request leaves no row in the transcript, and the name survives Reload Window.
 *
 * Harness: the real OMP with the mock model, which answers OMP's title request with the text of the `[title:…]` marker.
 */
import { expect, test } from "../support/fixtures.ts";

test("a new Chat session is titled after its first reply, on the row and the tab, without a trace in the transcript", async ({ desk }) => {
	test.setTimeout(300_000);
	const title = `Quote parsing ${Date.now().toString(36)}`;
	let page = await desk.window("alpha-desk");
	await desk.ready(page);
	// Run alone, this is the first session of a fresh environment: the runtime proof and the broker start are cold.
	let chat = await desk.newChatSession(page, "alpha-desk", 120_000);
	await desk.send(chat, `Explain how nested quotes are parsed [title:${title}]`);
	await expect(chat.getByText("Mock reply to: Explain how nested quotes are parsed")).toBeVisible({ timeout: 90_000 });

	// The first message holds the title too, inside its marker: the row and the tab must start with it.
	let row = (await desk.sessionsTree(page)).getByRole("treeitem", { name: new RegExp(`^alpha-desk, ${title}`) });
	await desk.revealSessionRow(page, row, 60_000);
	await expect(page.getByRole("tab", { name: new RegExp(`^${title}`) })).toBeVisible({ timeout: 30_000 });
	await expect(chat.getByText("Session renamed to")).toHaveCount(0);
	await expect(chat.locator(".omp-user"), "the request is no user row").toHaveCount(1);

	page = await desk.reloadWindow(page, "alpha-desk");
	row = (await desk.sessionsTree(page)).getByRole("treeitem", { name: new RegExp(`^alpha-desk, ${title}`) });
	await desk.revealSessionRow(page, row, 60_000);
	chat = desk.chat(page);
	await expect(chat.getByText("Mock reply to: Explain how nested quotes are parsed")).toBeVisible({ timeout: 60_000 });
	await expect(chat.getByText("Session renamed to"), "the replayed report is no row either").toHaveCount(0);
});
