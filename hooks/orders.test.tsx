import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const ROOT = '/factory'
const PANE = { plugin: 'startup-factory', component: 'Pane', requestId: 'startup-factory' } as const
const DOCK = { title: 'Startup Factory', isFocused: false, bodyColumns: 60, placement: 'dock' } as never
const BAND = { plugin: 'startup-factory', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false } as never } as const
const [CAFE, SWAP] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']

const order = (id: string, status: string, more = {}) => ({
  id, status, project: id === CAFE ? 'corner-cafe' : 'plant-swap', line: 'Standard line', title: `Order for ${id}`,
  station: 'implement', stationLabel: 'Implement', createdAt: '1970-01-01T00:00:00+00:00', request: null, isReady: false,
  url: `http://127.0.0.1:8787/?run=${id}`, ...more,
})
const station = (id: string, icon: string, status: string, name = id) => ({
  id, icon, status, name, role: id, label: name, crew: icon === 'stamp' ? 'human' : 'ai',
})
const visit = (stationId: string, round: number, status: string, more = {}) => ({
  id: `${stationId}-${round}`, station: stationId, round, status, startedAt: '1970-01-01T00:00:00+00:00',
  finishedAt: '1970-01-01T00:01:05+00:00', model: null, summary: '', inputs: [], inputRevision: null, outputs: [], outputRevision: null, ...more,
})
const line = (build: string, checks: string, review: string, handoff: string, rework = 'pending') => [
  station('specify', 'draft', 'passed', 'Brief'), station('approval', 'stamp', 'passed', 'Approve'),
  station('implement', 'build', build, 'Build'), station('verify', 'flask', checks, 'Checks'),
  station('review', 'lens', review, 'Review'), station('result', 'launch', handoff, 'Handoff'),
  station('rework', 'wrench', rework, 'Rework'),
]

type Hub = { list?: object[]; shown?: Record<string, object>; failure?: string; asked: string[] }

function answer(on: On, hub: Hub) {
  mock.clock(on, { now: 100_000 })
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_, e) => ({ value: e.path === `${ROOT}/projects.yaml` }))
  on('fs.read', () => ({ value: 'projects:\n  - name: corner-cafe\n  - name: plant-swap\n' }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const done = (exitCode: number, stdout: string, stderr = '') =>
      ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] !== 'startup') return done(1, '')
    hub.asked.push(e.argv.slice(3).join(' '))
    if (hub.failure !== undefined) return done(1, '', hub.failure)
    if (e.argv[3] === 'list') return done(0, JSON.stringify({ schemaVersion: 1, runs: hub.list ?? [] }))
    return done(0, JSON.stringify({ schemaVersion: 1, run: hub.shown?.[e.argv[4]!] }))
  })
}

const running = {
  ...order(CAFE, 'running'),
  stations: line('running', 'previous', 'pending', 'pending', 'passed'),
  visits: [
    visit('implement', 1, 'passed', { model: 'claude-sonnet-5-6', inputs: ['specify.ticket'], outputRevision: 'abcdef1234', summary: 'Added the hours.' }),
    visit('verify', 1, 'failed', { summary: 'One scenario has no test.' }),
    visit('implement', 2, 'running', { finishedAt: null }),
  ],
}

test('GIVEN no order under way WHEN the pane opens THEN no hall is drawn', async ($, on) => {
  const hub: Hub = { asked: [], list: [order(SWAP, 'stopped')] }
  answer(on, hub)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await ui.press({ key: 'refresh' })
  const drawings = (await ui.findAll({ type: 'Svg' })).map(svg => String(svg.props.alt))
  expect(drawings.filter(alt => alt.startsWith('Factory hall'))).toEqual([])
  expect(await ui.find({ type: 'Text', text: /stopped at Implement/ })).toBeDefined()
  // Only the overview is read: nothing asks for an order nobody looks at.
  expect(hub.asked).toEqual(['list --limit 10 --json'])
  await ui.unmount()
})

test('GIVEN an order being built again WHEN the pane opens THEN the hall lights its stations and tells each round', async ($, on) => {
  answer(on, { asked: [], list: [order(CAFE, 'running')], shown: { [CAFE]: running } })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await ui.press({ key: 'refresh' })

  const hall = (await ui.findAll({ type: 'Svg' })).find(svg => String(svg.props.alt).startsWith('Factory hall'))
  expect(hall?.props.alt).toBe(
    'Factory hall with the line Brief (passed), Approve (passed), Build (running), Checks (previous), Review, Handoff; Rework (passed) beside the belt',
  )
  const source = String(hall?.props.source)
  expect(source).toMatch(/belt-run moving/)
  // Not built yet in this round: the rocket is still a dashed plan, and stays on the ground.
  expect(source).toMatch(/class="plan"/)
  expect(source).not.toMatch(/class="hull"|class="rocket flying"/)

  expect(await ui.find({ type: 'Text', text: /^Round 2: working · 1 min 40 s$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Round 1: done · 1 min 5 s · claude-sonnet-5-6$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^In specify\.ticket$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Out revision abcdef1$/ })).toBeDefined()

  await ui.press({ key: 'station-verify' })
  expect(await ui.find({ type: 'Text', text: /One scenario has no test/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Added the hours/ })).toBeUndefined()
  await ui.press({ key: 'station-review' })
  expect(await ui.find({ type: 'Text', text: /^Review: not visited yet$/ })).toBeDefined()
  await ui.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal', props: DOCK })
  expect(await terminal.find({ type: 'Text', text: /Approve → Build \(running\) → Checks/ })).toBeDefined()
  await terminal.unmount()
})

test('GIVEN a finished order WHEN it is chosen THEN the rocket flies only for a real result', async ($, on) => {
  const stations = line('passed', 'passed', 'passed', 'passed')
  answer(on, {
    asked: [],
    list: [order(CAFE, 'completed', { isReady: true }), order(SWAP, 'completed')],
    shown: {
      [CAFE]: { ...order(CAFE, 'completed', { isReady: true }), stations, visits: [], pullRequest: 'https://github.com/x/y/pull/1' },
      [SWAP]: { ...order(SWAP, 'completed'), stations, visits: [] },
    },
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await ui.press({ key: 'refresh' })
  const hall = async () =>
    String((await ui.findAll({ type: 'Svg' })).find(svg => String(svg.props.alt).startsWith('Factory hall'))?.props.source)

  await ui.press({ key: `order-${CAFE}` })
  expect(await hall()).toMatch(/class="rocket flying"/)
  expect(await ui.find({ type: 'Link', text: /pull\/1/ })).toBeDefined()
  await ui.press({ key: `order-${SWAP}` })
  expect(await hall()).not.toMatch(/class="rocket flying"/)
  await ui.press({ key: `order-${SWAP}` })
  expect(await hall()).toBe('undefined')
  await ui.unmount()
})

test('GIVEN an order that waits for approval WHEN the person hides the call THEN it stays away until another one comes', async ($, on) => {
  const request = { kind: 'approval', station: 'approval', summary: 'Approve the plan' }
  const waiting = order(CAFE, 'waiting', { request, station: 'approval', stationLabel: 'Approval' })
  const hub: Hub = { asked: [], list: [waiting], shown: { [CAFE]: { ...waiting, stations: line('pending', 'pending', 'pending', 'pending'), visits: [] } } }
  answer(on, hub)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await pane.press({ key: 'refresh' })

  for (const surface of ['desktop', 'terminal'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: /corner-cafe waits for your approval at Approval/ })).toBeDefined()
    expect((await band.find({ type: 'Link' }))?.props.href).toBe(`http://localhost:8787/?run=${CAFE}`)
    await band.unmount()
  }
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await band.press({ key: 'hide-call' })
  expect(await band.find({ type: 'Text', text: /waits for/ })).toBeUndefined()
  hub.list = [waiting, order(SWAP, 'waiting', { request: { kind: 'questions', station: 'specify', summary: '' }, stationLabel: 'Brief' })]
  await pane.press({ key: 'refresh' })
  expect(await band.find({ type: 'Text', text: /plant-swap waits for your answer at Brief/ })).toBeDefined()
  await band.unmount()
  await pane.unmount()
})

test('GIVEN a Hub that stops answering WHEN the pane is refreshed THEN the last picture stands still and says so', async ($, on) => {
  const hub: Hub = { asked: [], list: [order(CAFE, 'running')], shown: { [CAFE]: running } }
  answer(on, hub)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await ui.press({ key: 'refresh' })
  hub.failure = 'Error: Cannot read the local Hub.'
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /Not live, last read just now\. Cannot read the local Hub\./ })).toBeDefined()
  const hall = (await ui.findAll({ type: 'Svg' })).find(svg => String(svg.props.alt).startsWith('Factory hall'))
  expect(String(hall?.props.source)).not.toMatch(/@keyframes/)
  await ui.unmount()
})

test('GIVEN an older startup CLI WHEN orders are read THEN the pane says what to update', async ($, on) => {
  answer(on, { asked: [], failure: "Usage: startup factory [OPTIONS]\n\nError: No such command 'runs'." })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: DOCK })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /Update the startup CLI to see orders/ })).toBeDefined()
  await ui.unmount()
})
