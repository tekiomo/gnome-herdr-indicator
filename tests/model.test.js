// Run with: gjs -m tests/model.test.js
import {summarize, agentLabel, agentStatus, dotStatus} from '../herdr-indicator@tekiomo.github.io/lib/model.js';

let failures = 0;
const check = (name, actual, expected) => {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        print(`ok   ${name}`);
    } else {
        failures++;
        print(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`);
    }
};

const sample = JSON.stringify({
    hidden_finished: 3,
    terminals: [
        {address: 't1', agent: 'claude-code', cwd: '/home/u/a', state: 'live', status: 'working', where: 'work / b'},
        {address: 't2', agent: 'claude-code', cwd: '/home/u/a', state: 'live', status: 'blocked', where: 'work / a'},
        {address: 't3', agent: 'claude-code', cwd: '/home/u/a', state: 'live', status: 'done', where: 'misc / 1'},
        {address: 't4', agent: 'claude-code', cwd: '/home/u/a', state: 'finished', status: 'blocked', where: 'old / 1'},
        {address: 't5', agent: 'zsh', cwd: '/home/u/a', state: 'live', status: null, where: 'shell / 1'},
        {address: 't6', agent: 'codex', cwd: '/home/u/proj', state: 'live', status: 'working'},
        {address: 't7', agent: 'claude-code', cwd: '/home/u/a', state: 'live', status: 'idle', where: 'work / c'},
    ],
});

const {agents, counts} = summarize(sample);
check('keeps only live agents, most urgent first',
    agents.map(a => a.address), ['t2', 't3', 't6', 't1', 't7']);
check('counts each status', counts, {blocked: 1, done: 1, working: 2, idle: 1});
check('falls back to the folder name without "where"',
    agents.find(a => a.address === 't6').label, 'proj');
check('treats a missing list as empty', summarize('{}').agents, []);
check('falls back to the address last', agentLabel({address: 't9'}), 't9');

// The first line of `hc events`: status objects and labels.
const snapshot = JSON.stringify({
    channel: null,
    seq: 10,
    terminals: [
        {address: 'a1', state: 'live', status: {app: 'claude-code', state: 'done'}, turn: 11,
            labels: {'herdr.seen': '11', where: 'work / seen'}},
        {address: 'a2', state: 'live', status: {app: 'claude-code', state: 'done'}, turn: 12,
            labels: {'herdr.seen': '11', where: 'work / unseen'}},
        {address: 'a3', state: 'live', status: {app: 'claude-code', state: 'working'}, turn: 5,
            labels: {'herdr.seen': '5', where: 'work / busy'}},
        {address: 'a4', state: 'live', status: null, turn: 0, labels: {where: 'shell / 1'}},
        {address: 'a5', state: 'finished', status: null, turn: 3, labels: {}},
    ],
});
const snap = summarize(snapshot);
check('a done agent already seen counts as idle',
    snap.agents.map(a => [a.address, a.status]), [['a2', 'done'], ['a3', 'working'], ['a1', 'idle']]);
check('takes the label from the where label', snap.agents[0].label, 'work / unseen');
check('a done agent without a seen label stays done',
    agentStatus({status: 'done', turn: 3}), 'done');

// A blocked agent still waits for an answer after it has been looked at.
const blockedSeen = summarize(JSON.stringify({terminals: [
    {address: 'b1', state: 'live', status: {app: 'claude-code', state: 'blocked'}, turn: 1,
        labels: {'herdr.seen': '1'}},
]}));
check('a blocked agent sets the dot even when seen', dotStatus(blockedSeen.counts), 'blocked');
check('blocked comes before done for the dot', dotStatus({done: 2, blocked: 1}), 'blocked');
check('done sets the dot when nothing is blocked', dotStatus({blocked: 0, done: 1}), 'done');
check('no dot for working and idle agents', dotStatus({working: 2, idle: 1}), null);
check('no dot without counts', dotStatus(undefined), null);

if (failures > 0) {
    print(`${failures} failed`);
    imports.system.exit(1);
}
print('all passed');
