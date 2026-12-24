import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { FakeRpcChannel } from "./fake-channel.ts";
import { RpcSession, type RpcSessionOutput } from "./session.ts";
import { ManualTimers, tick } from "./test-support.ts";

const sessions: RpcSession[] = [];
afterEach(() => {
	for (const session of sessions.splice(0)) session.dispose();
});

const RENAMED = "Session renamed to Nested quote parsing.";
const DECLINED = "Could not generate a session title. Use /rename <title> to set one.";

async function boot(options: { name?: string; source?: string } = {}) {
	const channel = new FakeRpcChannel();
	const child: { name?: string } = { name: options.name };
	channel.handlers.set("get_available_commands", () => ({ data: { commands: [{ name: "rename", source: options.source ?? "builtin" }] } }));
	channel.handlers.set("get_state", () => ({ data: { sessionId: "sess-1", isStreaming: false, isCompacting: false, isSettled: true, ...(child.name === undefined ? {} : { sessionName: child.name }) } }));
	// As OMP 19.2.1 answers a builtin it runs in the background: the acknowledgement at once, the name and the report later.
	channel.handlers.set("prompt", () => ({ data: { agentInvoked: false } }));
	const timers = new ManualTimers();
	const session = new RpcSession({ channel, sessionFile: null, cwd: "D:\\scratch", hostNonce: "host-a", timers, fileExists: async () => true, watchdogIntervalMs: 60 * 60_000 });
	sessions.push(session);
	const outputs: RpcSessionOutput[] = [];
	session.subscribe(output => outputs.push(output));
	await session.start();
	await tick();
	const turn = async (): Promise<void> => {
		channel.emit({ type: "agent_start" });
		channel.emit({ type: "agent_end", isTerminal: true, messages: [] });
		channel.emit({ type: "session_settled" });
		await tick();
	};
	const report = async (text: string): Promise<void> => {
		channel.emit({ type: "command_output", text });
		await tick();
	};
	return {
		channel, child, session, timers, turn, report,
		requests: () => channel.commandsOfType("prompt").filter(command => command.message === "/rename").length,
		rows: () => session.model.ephemeral.filter(item => item.kind === "command_output").length,
		titles: () => outputs.flatMap(output => (output.type === "event" && output.frame.type === "session_info_update" ? [output.frame.title] : [])),
	};
}

describe("automatic session title", () => {
	it("asks OMP once a turn settled, takes the name and shows no row for the report", async () => {
		const rig = await boot();
		assert.equal(rig.requests(), 0, "a session without a turn is not named");
		await rig.turn();
		assert.equal(rig.requests(), 1);
		rig.child.name = "Nested quote parsing";
		rig.channel.emit({ type: "session_info_update", title: "Nested quote parsing", sessionId: "sess-1" });
		await rig.report(RENAMED);
		assert.deepEqual(rig.titles(), ["Nested quote parsing"]);
		assert.equal(rig.rows(), 0);
		await rig.turn();
		assert.equal(rig.requests(), 1, "a named session is left alone");
	});

	it("leaves a session that has a name alone", async () => {
		const rig = await boot({ name: "My own name" });
		await rig.turn();
		assert.equal(rig.requests(), 0);
	});

	it("does not ask while background work keeps the turn open", async () => {
		const rig = await boot();
		rig.channel.emit({ type: "agent_start" });
		rig.channel.emit({ type: "agent_end", isTerminal: false, awaitingAsyncWork: true, outcome: "stop" });
		await tick();
		assert.equal(rig.requests(), 0);
	});

	it("asks again on a later turn when OMP declines, three times at most, and not while a request is out", async () => {
		const rig = await boot();
		await rig.turn();
		await rig.turn();
		assert.equal(rig.requests(), 1, "the first request has not reported");
		for (let request = 1; request <= 3; request += 1) {
			assert.equal(rig.requests(), request);
			await rig.report(DECLINED);
			await rig.turn();
		}
		assert.equal(rig.requests(), 3);
		assert.equal(rig.rows(), 0);
	});

	it("asks again after a Stop, which cancels the title without a report", async () => {
		const rig = await boot();
		await rig.turn();
		await rig.session.abortAndRestore("stop-1");
		await rig.turn();
		assert.equal(rig.requests(), 2);
	});

	it("shows the report of a /rename the user typed, also over a request that is out", async () => {
		const rig = await boot();
		await rig.turn();
		await rig.session.prompt({ requestId: "typed-1", text: "/rename Mine" });
		await rig.report("Session renamed to Mine.");
		assert.equal(rig.rows(), 1);
	});

	it("sends nothing from a window without input, or when rename is not OMP's builtin", async () => {
		const passive = await boot();
		passive.channel.setOwned(false);
		await passive.turn();
		assert.equal(passive.requests(), 0);
		const other = await boot({ source: "extension" });
		await other.turn();
		assert.equal(other.requests(), 0);
	});

	it("stops asking when the text started a turn instead of running as a command", async () => {
		const rig = await boot();
		rig.channel.handlers.set("prompt", () => ({}));
		await rig.turn();
		await rig.turn();
		assert.equal(rig.requests(), 1);
	});
});
