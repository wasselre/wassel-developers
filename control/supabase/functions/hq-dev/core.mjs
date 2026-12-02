// The hq-dev Edge Function's logic without Deno: the connector's tools, the MCP (JSON-RPC over HTTP) handler, the
// upload checks and the transcriber's request and answer. index.ts supplies the database, storage and fetch.
// Every tool is one development-space operation of control_private.hq_dev_run (goals: hq_goals_run; the Wassel map's
// flows: hq_flows_run), so the connector can do exactly what an operator with hq.dev.use can do in HQ, and nothing
// outside the development space.

export const MCP_PROTOCOL = '2025-06-18';
const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'wassel-hq-dev', title: 'Wassel HQ development space', version: '1.3.1' };
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const WIZPER = 'fal-ai/wizper';

const id = { type: 'string', description: 'UUID' };
const ws = { type: 'string', description: 'Workspace key, e.g. property, sales, marketing, inventory, brokers, finance, procurement, legal, hr, website, technical, general' };
const text = (description) => ({ type: 'string', description });
const strings = (description) => ({ type: 'array', items: { type: 'string' }, description });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

/** name → { op, description, inputSchema, write } */
export const TOOLS = [
  { name: 'whoami', op: 'whoami', description: 'Which HQ operator this connection acts as.', inputSchema: obj({}) },
  { name: 'list_workspaces', op: 'workspaces.list', description: 'Every workspace with counts: processes by status (unrated, not_usable, works, proven), confirmed processes, sources, screens, screens linked to no step, open tickets.', inputSchema: obj({}) },
  { name: 'list_operators', op: 'operators.list', description: 'Operators a ticket can be assigned to (id and email).', inputSchema: obj({}) },
  { name: 'list_processes', op: 'processes.list', description: "A workspace's processes, each with status, whether a real operator confirmed it, and counts. For the board (frames, boxes, arrows) use get_board.", inputSchema: obj({ workspace: ws }, ['workspace']) },
  { name: 'get_process', op: 'process.get', description: 'One process: its steps (roles, rules, exceptions, linked screens with pictures), the arrows that start in it, sources and tickets.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_process', op: 'process.save', write: true, description: 'Create a process (workspace and title) or change one (id). status is null, not_usable, works or proven (works and proven need at least one step; proven also needs confirmed true). confirmed true needs confirmedSource (a person or interview source id) or confirmedNote saying who confirmed it. Pass version to refuse a save over someone else\'s change.', inputSchema: obj({ id, workspace: ws, title: text('2-200 characters'), description: text('What the process is for'), parentId: { type: ['string', 'null'], description: 'Older callers: draws an arrow from this process to the saved one (there are no subprocesses)' }, status: { type: ['string', 'null'], enum: ['not_usable', 'works', 'proven', null] }, statusNote: text('Why this status'), confirmed: { type: 'boolean' }, confirmedSource: { type: ['string', 'null'] }, confirmedNote: text('Who confirmed it and how'), sort: { type: 'number' }, version: { type: 'number' } }) },
  { name: 'delete_process', op: 'process.delete', write: true, description: 'Delete a process with its steps and their arrows. Other processes stay. Tickets stay, without that target.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_step', op: 'step.save', write: true, description: 'Create a step (processId and title; after = an existing step it follows, which draws the arrow) or change one (id); for boxes placed on the board prefer add_board_box. roles: who does it. rules: the business rules. exceptions: the real exceptions met in the field, one per entry.', inputSchema: obj({ id, processId: id, title: text('2-200 characters'), description: text('What happens in this step'), roles: strings('Who does it'), rules: text('Rules that apply'), exceptions: strings('Real exceptions, one per entry'), after: id, sort: { type: 'number' }, version: { type: 'number' } }) },
  { name: 'delete_step', op: 'step.delete', write: true, description: 'Delete a step and its arrows and links.', inputSchema: obj({ id }, ['id']) },
  { name: 'connect_steps', op: 'edge.save', write: true, description: 'Draw an arrow from one step to another in the same process, with an optional label (for example a condition). draw_arrow also joins steps of different processes.', inputSchema: obj({ from: id, to: id, label: text('Optional') }, ['from', 'to']) },
  { name: 'disconnect_steps', op: 'edge.delete', write: true, description: 'Remove the arrow between two steps.', inputSchema: obj({ from: id, to: id }, ['from', 'to']) },
  { name: 'get_board', op: 'board.get', description: "A workspace's whiteboard: each process is a frame (x, y, w, h on the board) holding its steps; a step's x, y are its box's top-left corner inside its frame (boxes are about 180 by 70; leave the frame's top 56 for its title). kind: step, decide (a question whose arrows are its answers), start (start or end) or note. edges are arrows between steps (they may cross processes); links are arrows between processes. Each box lists its source ids, screen keys and tickets.", inputSchema: obj({ workspace: ws }, ['workspace']) },
  { name: 'add_board_process', op: 'board.process_add', write: true, description: 'Add a process frame to a workspace board at x, y (default size 900 by 400). after = a process it follows, which draws the arrow between them.', inputSchema: obj({ workspace: ws, title: text('2-200 characters'), x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number', minimum: 200, maximum: 20000 }, h: { type: 'number', minimum: 120, maximum: 20000 }, after: id }, ['workspace', 'title']) },
  { name: 'add_board_box', op: 'board.step_add', write: true, description: 'Add a box to a process frame: kind step, decide, start or note, at x, y inside the frame. after = an existing step (any process of the workspace) it follows, which draws the arrow; label = the word on that arrow (for a decision: its answer, e.g. Yes). note = the text of a note box.', inputSchema: obj({ processId: id, kind: { type: 'string', enum: ['step', 'decide', 'start', 'note'] }, title: text('2-200 characters'), note: text('Note text'), x: { type: 'number' }, y: { type: 'number' }, after: id, label: text('Word on the arrow from after') }, ['processId', 'title']) },
  { name: 'save_box_text', op: 'board.text', write: true, description: "Change a process's or a step's words: title, note, rules (kind = process or step), or a step's kind (boxKind).", inputSchema: obj({ kind: { type: 'string', enum: ['process', 'step'] }, id, title: text('2-200 characters'), note: text('What people said, anything worth remembering'), rules: text('Conditions and exceptions'), boxKind: { type: 'string', enum: ['step', 'decide', 'start', 'note'], description: "Change a step's kind" }, version: { type: 'number', description: 'Refuse the save if someone changed the box since you read it' } }, ['kind', 'id']) },
  { name: 'draw_arrow', op: 'board.edge_save', write: true, description: 'Draw or change an arrow from one step to another anywhere in the same workspace, with an optional word (label) and dashed line.', inputSchema: obj({ from: id, to: id, label: text('Optional word'), dashed: { type: 'boolean' } }, ['from', 'to']) },
  { name: 'link_processes', op: 'board.link_save', write: true, description: 'Draw or change an arrow from one process to another in the same workspace (the process map), with an optional word and dashed line.', inputSchema: obj({ from: id, to: id, label: text('Optional word'), dashed: { type: 'boolean' } }, ['from', 'to']) },
  { name: 'unlink_processes', op: 'board.link_delete', write: true, description: 'Remove an arrow between two processes (id from get_board links).', inputSchema: obj({ id }, ['id']) },
  { name: 'move_on_board', op: 'board.place', write: true, description: 'Move or resize on the board: items [{kind: process, id, x, y, w?, h?} | {kind: step, id, x, y, processId?}]. A step given another processId (same workspace) moves into that process with its arrows.', inputSchema: obj({ items: { type: 'array', items: { type: 'object' } } }, ['items']) },
  { name: 'set_process_stage', op: 'board.stage', write: true, description: "Set where a process's business map stands: mapping (still being mapped from the sources) or mapped (the map is enough to draft a flow from; it may still wait for an operator's confirmation). The work after the map (comparing with the app, refining, building, testing, ready) is the stage of the flows that cover the process: set_flow_stage. Separate from status (not_usable / works / proven), which says how well Wassel runs it. The former stages (app_mapping … ready) are refused with stage_moved_to_flows. Pass version to refuse a save over someone else's change.", inputSchema: obj({ id, stage: { type: 'string', enum: ['mapping', 'mapped'] }, version: { type: 'number' } }, ['id', 'stage']) },
  { name: 'list_board_processes', op: 'board.list', description: "A workspace's processes as a list: each with its stage, status, operator confirmation, steps, steps that have app screens, sources and open tickets.", inputSchema: obj({ workspace: ws }, ['workspace']) },
  { name: 'workspaces_overview', op: 'board.overview', description: 'Every workspace with its number of processes, confirmed processes, and how many processes are at each stage and each status.', inputSchema: obj({}) },
  { name: 'list_sources', op: 'sources.list', description: 'Sources (competitor, person, interview, report, file, link), optionally of one kind, linked to one workspace (directly or through its processes and steps), or matching a search.', inputSchema: obj({ kind: { type: 'string', enum: ['competitor', 'person', 'interview', 'report', 'file', 'link'] }, workspace: ws, search: text('Words in the title, summary or address') }) },
  { name: 'get_source', op: 'source.get', description: 'One source in full: summary or notes, details, consent, transcript, files and links.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_source', op: 'source.save', write: true, description: 'Create a source (kind and title) or change one (id). details by kind — competitor: {sites:[{url,label}], country}; person: {role, organisation, contact, person_kind: operator|expert|other}; interview: {held_on: YYYY-MM-DD, participants, person_source: person source id, medium: in_person|call|video|other}; report: {author}. consent (person, interview): {status: given|refused|not_asked, how: verbal|written|recorded, on: YYYY-MM-DD, note}. links on creation: [{kind: workspace|process|step, id}]. A link source needs url.', inputSchema: obj({ id, kind: { type: 'string', enum: ['competitor', 'person', 'interview', 'report', 'file', 'link'] }, title: text('2-200 characters'), summary: text('Notes, summary or the report itself (markdown)'), url: text('https:// address'), details: { type: 'object' }, consent: { type: 'object' }, links: { type: 'array', items: { type: 'object' } }, version: { type: 'number' } }) },
  { name: 'delete_source', op: 'source.delete', write: true, description: 'Delete a source with its files and links.', inputSchema: obj({ id }, ['id']) },
  { name: 'link_source', op: 'source.link', write: true, description: 'Link a source to a workspace (id = workspace key), a process or a step. One source can be linked to any number of them.', inputSchema: obj({ sourceId: id, kind: { type: 'string', enum: ['workspace', 'process', 'step'] }, id: text('Workspace key, process id or step id'), note: text('Why it is linked') }, ['sourceId', 'kind', 'id']) },
  { name: 'unlink_source', op: 'source.unlink', write: true, description: 'Remove a link between a source and a workspace, process or step.', inputSchema: obj({ sourceId: id, kind: { type: 'string', enum: ['workspace', 'process', 'step'] }, id: text('Workspace key, process id or step id') }, ['sourceId', 'kind', 'id']) },
  { name: 'save_transcript', op: 'transcript.save', write: true, description: "Write or replace an interview source's transcript.", inputSchema: obj({ sourceId: id, text: text('The transcript') }, ['sourceId', 'text']) },
  { name: 'list_screens', op: 'screens.list', description: "The app's screens: pages and tabs from the access catalogue and named views inside them (pop-ups, drawers, dialogs), each with its current picture and the steps it serves. unlinkedOnly lists screens linked to no step: candidates for removal.", inputSchema: obj({ workspace: ws, unlinkedOnly: { type: 'boolean' }, includeRetired: { type: 'boolean' } }) },
  { name: 'save_screen_view', op: 'screen.view_save', write: true, description: 'Add or rename a named view inside a page or tab (a pop-up, drawer or dialog). name is a short slug; the view key becomes pageKey/name.', inputSchema: obj({ pageKey: text('Page or tab key'), name: text('Slug, e.g. renew-dialog'), labelEn: text('English name'), labelAr: text('Arabic name'), viewKind: { type: 'string', enum: ['popup', 'drawer', 'dialog', 'other'] } }, ['pageKey', 'name', 'labelEn', 'labelAr']) },
  { name: 'delete_screen_view', op: 'screen.view_delete', write: true, description: 'Delete a named view (not a page or tab).', inputSchema: obj({ key: text('pageKey/name') }, ['key']) },
  { name: 'set_screen_route', op: 'screen.route', write: true, description: 'Set the app address the automatic capture opens for a page or tab, e.g. /property-management/agreements.', inputSchema: obj({ key: text('Screen key'), route: text('Path starting with /, or empty to clear') }, ['key', 'route']) },
  { name: 'link_step_screens', op: 'step.screens', write: true, description: 'Link screens to a step (add) or unlink them (remove), by screen key.', inputSchema: obj({ stepId: id, add: strings('Screen keys to link'), remove: strings('Screen keys to unlink') }, ['stepId']) },
  { name: 'list_tickets', op: 'tickets.list', description: "Development tickets in their order. status: active (default: open, building, checking), all, or one status. assignee: an operator id, or \"me\". whose: to_check lists tickets being checked that the caller opened (they check and close them).", inputSchema: obj({ workspace: ws, status: { type: 'string', enum: ['active', 'all', 'open', 'building', 'checking', 'done', 'dropped'] }, assignee: text('Operator id, or "me"'), whose: { type: 'string', enum: ['to_check'] } }) },
  { name: 'workspace_week', op: 'workspace.week', description: "What moved in a workspace in the last 7 days, for the Thursday demo: tickets done (with how each was checked), ticket counts by status, processes whose status or confirmation changed, flows of the Wassel map started or moved to another stage (flowChanges), new sources.", inputSchema: obj({ workspace: ws }, ['workspace']) },
  { name: 'decide_screen', op: 'screen.decide', write: true, description: 'Record what was decided about a screen: keep (note says why, required) or remove; null clears it. Kept screens leave the removal-candidate list.', inputSchema: obj({ key: text('Screen key'), decision: { type: ['string', 'null'], enum: ['keep', 'remove', null] }, note: text('Why') }, ['key']) },
  { name: 'get_ticket', op: 'ticket.get', description: 'One ticket in full: what is wrong, how to check it is fixed, the steps, processes and screens it concerns with each step\'s roles, rules, real exceptions and screens, mockup, files and comments. By id or number.', inputSchema: obj({ id, number: { type: 'number' } }) },
  { name: 'save_ticket', op: 'ticket.save', write: true, description: "Create a ticket (workspace, title, problem) or change one (id). targets is the selection it concerns: [{kind: step|process|screen|station, id}] — one step, several steps, one or more processes (all in the ticket's workspace), screens (id = screen key, e.g. for removing one), or stations of the Wassel map (in the ticket's workspace; targets with a station replace its station links, targets without any leave them); it replaces the list when given. checkText says how to check it is fixed. status: open, building, checking, done, dropped. mockupFile: a file of role mockup already on this ticket.", inputSchema: obj({ id, workspace: ws, title: text('3-200 characters'), problem: text('What is wrong'), checkText: text('How to check it is fixed'), status: { type: 'string', enum: ['open', 'building', 'checking', 'done', 'dropped'] }, assignee: { type: ['string', 'null'] }, targets: { type: 'array', items: obj({ kind: { type: 'string', enum: ['step', 'process', 'screen', 'station'] }, id: text('Step, process or station id, or screen key') }, ['kind', 'id']) }, mockupFile: { type: ['string', 'null'] }, version: { type: 'number' } }) },
  { name: 'comment_ticket', op: 'ticket.comment', write: true, description: 'Add a comment to a ticket.', inputSchema: obj({ ticketId: id, body: text('The comment') }, ['ticketId', 'body']) },
  { name: 'reorder_tickets', op: 'tickets.reorder', write: true, description: "Put a workspace's tickets in order from the top; tickets not named keep their order after them.", inputSchema: obj({ workspace: ws, ids: strings('Ticket ids, top first') }, ['workspace', 'ids']) },
  { name: 'delete_ticket', op: 'ticket.delete', write: true, description: 'Delete a ticket with its files and comments.', inputSchema: obj({ id }, ['id']) },
  { name: 'upload_file', special: 'upload', write: true, description: "Store a file (base64) on a source (role attachment, screenshot or recording), a ticket (attachment, screenshot, mockup = a standalone HTML file, video or voice), a screen (picture: the screen's current picture, png/jpeg/webp) or a station of the Wassel map (ownerId = station id; role picture, png/jpeg/webp, or mockup, a standalone HTML file: the station's screen idea, replacing its earlier one). Up to 15 MB. A recording needs the interview's consent given. For a ticket mockup, then call save_ticket with mockupFile.", inputSchema: obj({ ownerKind: { type: 'string', enum: ['source', 'ticket', 'screen', 'station'] }, ownerId: text('Source id, ticket id, screen key or station id'), role: { type: 'string', enum: ['attachment', 'screenshot', 'recording', 'mockup', 'video', 'voice', 'picture'] }, name: text('File name with extension'), mime: text('Media type, e.g. image/png, text/html, audio/mp4'), data: text('The file, base64') }, ['ownerKind', 'ownerId', 'role', 'name', 'mime', 'data']) },
  { name: 'get_file_url', special: 'fileUrl', description: 'A link valid for 10 minutes to read a stored file (an attachment, recording, mockup or picture).', inputSchema: obj({ id }, ['id']) },
  { name: 'delete_file', special: 'deleteFile', write: true, description: 'Delete a stored file.', inputSchema: obj({ id }, ['id']) },
  { name: 'transcribe_recording', special: 'transcribe', write: true, description: "Send an interview's recording (fileId) to the transcriber; the transcript lands on the source. Check with get_source; call again with check true to collect a finished one.", inputSchema: obj({ sourceId: id, fileId: id, check: { type: 'boolean' } }, ['sourceId']) },
];

// Development goals (docs/hq/goals.md): run by control_private.hq_goals_run through public.hq_dev_goals_connector.
const goal_status = { type: 'string', enum: ['on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check'], description: 'Only if it changed' };
const GOAL_TOOLS = [
  { name: 'list_goals', op: 'goals.list', description: "The team's development goals in the owner's order, each with its end goal, responsible person, helpers, target date, days left, status (on_track, at_risk, stuck, paused, ready_to_check, done, dropped), late, quiet (no update for two working days), now (the person's top three), done-when checks and linked tickets done, and the last update. status: active (default), finished or all. person: an operator id, or \"me\". Also returns updatedToday (goal ids the caller already updated today), outsideToday and openAsks.", inputSchema: obj({ status: { type: 'string', enum: ['active', 'finished', 'all'] }, person: text('Operator id, or "me"') }) },
  { name: 'get_goal', op: 'goal.get', description: 'One goal in full: end goal and its earlier wording, done-when checks, links (tickets, processes, addresses), the asks added to it, and its log of daily updates and events, newest first.', inputSchema: obj({ id }, ['id']) },
  { name: 'post_goal_update', op: 'update.post', write: true, description: "Write the person's daily update on a goal: happened (what happened today, exactly), blocked (what stops it, optional), next (the next step, required on a goal) and, only if it changed, status (on_track, at_risk, stuck, paused, ready_to_check). Leave goalId out for work outside the goals. ALWAYS show the person the draft and post only after they agree; the update is marked as written via Claude. links: up to 5 https addresses (a screenshot, a pull request).", inputSchema: obj({ goalId: id, happened: text('What happened today, 3-4000 characters'), blocked: text('What is blocking it'), next: text('The next step'), status: goal_status, links: strings('https addresses') }, ['happened']) },
  { name: 'edit_goal_update', op: 'update.edit', write: true, description: "Correct one of the caller's own updates, the same day only. Later corrections are a new update.", inputSchema: obj({ id, happened: text('What happened'), blocked: text('What is blocking it'), next: text('The next step'), links: strings('https addresses') }, ['id']) },
  { name: 'set_goal_status', op: 'goal.status', write: true, description: "Only with the person's agreement: move a goal to on_track, at_risk, stuck, paused or ready_to_check (when every done-when check is met). done (with note) and dropped are for people who manage goals. Pass version to refuse a save over someone else's change.", inputSchema: obj({ id, status: { type: 'string', enum: ['on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check', 'done', 'dropped'] }, note: text('Why; required for done'), version: { type: 'number' } }, ['id', 'status']) },
  { name: 'tick_goal_check', op: 'check.tick', write: true, description: "Only with the person's agreement: tick (done true) or untick a done-when check of a goal. Refused on a finished goal.", inputSchema: obj({ id, done: { type: 'boolean' } }, ['id', 'done']) },
  { name: 'link_goal', op: 'goal.link', write: true, description: "Only with the person's agreement: link a development ticket (id or number), a process (id) or an https address (url, label, e.g. a GitHub issue) to a goal. Refused on a finished goal.", inputSchema: obj({ goalId: id, kind: { type: 'string', enum: ['ticket', 'process', 'url'] }, id, number: { type: 'number' }, url: text('https address'), label: text('Short name for the address') }, ['goalId', 'kind']) },
  { name: 'capture_ask', op: 'ask.save', write: true, description: "Put a new ask that came up on WhatsApp, in a meeting or on a call into the New asks inbox in one line, instead of starting work on it. The owner decides it (a new goal, add to a goal, later or no).", inputSchema: obj({ title: text('What is asked, 3-300 characters'), askedBy: text('Who asked'), whereFrom: { type: 'string', enum: ['whatsapp', 'meeting', 'call', 'other'] }, note: text('Anything else worth keeping') }, ['title']) },
  { name: 'list_asks', op: 'asks.list', description: 'New asks: open (default: waiting or later), decided, or all.', inputSchema: obj({ filter: { type: 'string', enum: ['open', 'decided', 'all'] } }) },
  { name: 'goals_week', op: 'goals.week', description: "What each person wrote in the last 7 days (or since a YYYY-MM-DD day, at most 62 days back): updates on goals and work outside the goals, newest first.", inputSchema: obj({ since: text('YYYY-MM-DD') }) },
  { name: 'save_goal', op: 'goal.save', write: true, description: 'For people who manage goals: create a goal (title, endGoal = the full picture of done in plain words, ownerId = the one responsible person (required), helpers, startOn, targetOn YYYY-MM-DD, workspace, checks = 3 to 6 done-when lines) or change one (id). A changed end goal keeps its earlier wording; moved dates and a new responsible person are logged. When you propose a goal yourself (rather than write down one the person decided), pass draft true: it shows as a draft until a manager confirms it in HQ.', inputSchema: obj({ id, title: text('2-200 characters'), draft: { type: 'boolean' }, endGoal: text('10-4000 characters'), ownerId: { type: ['string', 'null'] }, helpers: strings('Operator ids'), startOn: text('YYYY-MM-DD'), targetOn: { type: ['string', 'null'] }, workspace: { type: ['string', 'null'] }, checks: strings('Done-when lines, on creation'), version: { type: 'number' } }) },
  { name: 'decide_ask', op: 'ask.decide', write: true, description: "For people who manage goals, with their agreement: decide a new ask. new_goal (endGoal and ownerId required; title, targetOn, checks optional), added (goalId; asCheck true adds it to done-when, asTicket true opens a development ticket in workspace, default the goal's, linked to the goal), later or no (note = why). reopen undoes later or no.", inputSchema: obj({ id, decision: { type: 'string', enum: ['new_goal', 'added', 'later', 'no', 'reopen'] }, goalId: id, asCheck: { type: 'boolean' }, asTicket: { type: 'boolean' }, workspace: ws, endGoal: text('For new_goal'), title: text('For new_goal'), ownerId: { type: ['string', 'null'] }, targetOn: text('YYYY-MM-DD'), checks: strings('Done-when lines for new_goal'), note: text('Why') }, ['id', 'decision']) },
  { name: 'list_team', op: 'goals.people', description: 'The people a goal can be given to (id and email).', inputSchema: obj({}) },
].map((tool) => ({ ...tool, goals: true }));
TOOLS.push(...GOAL_TOOLS);

// The Wassel map («خريطة وصل», docs/hq/dev-space.md): flows run by control_private.hq_flows_run through
// public.hq_dev_flows_connector.
const flowStage = { type: 'string', enum: ['drafting', 'comparing', 'refining', 'building', 'testing', 'ready'] };
const appMark = { type: ['string', 'null'], enum: ['exists', 'differs', 'missing', null], description: 'exists (already in the app), differs (there but done differently), missing; null clears it' };
const version = { type: 'number', description: 'The version you read; refuses the save if someone changed it since' };
const items = (properties, required, description) => ({ type: 'array', description, items: { type: 'object', properties, required } });
const point = (withFlow, description) => items({ text: text('What it is, in the business\'s words'), stepId: text('A business step (any process)'),
  removedStep: text('As read: a step since removed from the map (keep it, or give a stepId)'),
  ...(withFlow ? { flowId: text('Another flow') } : {}) }, ['text'], description);
const fieldProps = {
  name: text('1-200 characters'), section: text('A heading inside the screen, e.g. Fees; optional'),
  need: { type: 'string', enum: ['required', 'conditional', 'optional'] }, condition: text('When it is needed (required for conditional)'),
  origin: { type: 'string', enum: ['typed', 'picked', 'wassel', 'camera', 'file'], description: 'typed, picked from a list, filled by Wassel, the camera, a file' },
  originNote: text('Detail, e.g. "from the company\'s list of services"'),
  reason: text('Why, in a few words'), reasonStepId: text('The business step (in ANY process) that needs it'),
  proposal: { type: 'boolean', description: 'true when the map gives no source for it (shown as a proposal); then no reasonStepId' },
};
const FLOW_TOOLS = [
  { name: 'list_flows', op: 'flows.list', description: "A workspace's flows (the Wassel map) in order, each with its stage, the processes it covers, its stations as a strip (number, title, executor, app mark), its records (recordList: ids other flows' stations can read from), field, question, coverage (covered, full, leftOut = uncovered steps a question cites), comparison (markCounts) and ticket counts and its handoffs; and uncovered: the workspace's processes no flow covers yet.", inputSchema: obj({ workspace: ws }, ['workspace']) },
  { name: 'get_flow', op: 'flow.get', description: 'One flow in full: summary, processes covered and the other processes its stations touch, starts, ends, handoffs (and flows that hand off to it), settings it needs, records with their states, stations (executor, role, place, when, steps covered full or partial, reads, fields, screen idea, checks, then, question numbers, app mark, tickets), numbered open questions, and coverage: for each covered process, its steps (notes left out), the stations covering each (full or partial) and the questions citing it; a step with no station and no question is a gap, one a question cites is left out on purpose for now. A start or end box of the map (kind start) that the flow names in its starts, ends or handoffs is placed by the flow (steps[].points: start, end, handoff) and counts as covered in full. A business step deleted from the map shows as removed (covers[].removed, removedStep on starts, ends, handoffs and checks, reasonStepRemoved on a field): pass removedStep back to keep it, or give the line another step.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_flow', op: 'flow.save', write: true, description: "Create a flow (workspace, title) or change one (id). A flow is how a piece of work should run inside Wassel, drafted from the business map only; it can cover several processes. processIds: the processes it covers (replaces the list). starts and handoffs: [{text, stepId?, flowId?}] (a start can come from another flow; a handoff goes to a flow, at a step); ends: [{text, stepId?}]; settings: [{name, detail}] it needs from the company (a list of services, a grace period). Lists replace when given. Two flows of one workspace cannot share a name (flow_exists): list_flows first, and change the existing flow instead of creating a twin.", inputSchema: obj({ id, workspace: ws, title: text('2-200 characters'), summary: text('What the flow does, plainly'), processIds: strings('Process ids it covers'),
    starts: point(true, 'Where it starts; several allowed'), ends: point(false, 'How it ends'), handoffs: point(true, 'What it hands off, to which flow'),
    settings: items({ name: text('The setting'), detail: text('Optional') }, ['name'], 'Company settings it needs'), version }) },
  { name: 'set_flow_stage', op: 'flow.stage', write: true, description: "Move a flow to the stage the work on it has reached, with the person's agreement: drafting (written from the map), comparing (stations and fields marked against the app), refining (the flow and the map improved together), building (tickets for the gap), testing (real exceptions run on TEST), ready.", inputSchema: obj({ id, stage: flowStage, version }, ['id', 'stage']) },
  { name: 'delete_flow', op: 'flow.delete', write: true, description: 'Delete a flow with its records, stations, fields, questions and station files. Processes, steps and tickets stay.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_flow_record', op: 'record.save', write: true, description: "Create (flowId, name) or change (id) a record the flow creates or changes (a management request, a payment schedule), with its states in order. itemName names the items inside it that have their own states (Payment). Each state: name, scope record|item (item needs itemName), by station|time (time: timeRule says when, e.g. two weeks before it is due), open true for a state the map does not settle (a question), line to show states on separate lines (Late), note. states replaces the list; pass each existing state's id to keep it (stations' then point at state ids).", inputSchema: obj({ id, flowId: id, name: text('1-200 characters'), action: { type: 'string', enum: ['creates', 'changes'] }, itemName: text('The items with their own states, e.g. Payment'), note: text('Optional'),
    states: items({ id, name: text('The state'), scope: { type: 'string', enum: ['record', 'item'] }, by: { type: 'string', enum: ['station', 'time'] }, timeRule: text('When time moves it'), open: { type: 'boolean' }, line: text('Optional line label'), note: text('Optional') }, ['name'], 'States in order'), version }) },
  { name: 'delete_flow_record', op: 'record.delete', write: true, description: 'Delete a record and its states; stations that read it keep its name.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_station', op: 'station.save', write: true, description: "Create (flowId, title, executor; after = a station it follows, else at the end) or change (id) a station: one piece of work done by a system user in one place in Wassel, by the system on its own, or by an external party (owner, tenant, supplier). role: who (Property manager). place: phone, desk or both. runsWhen: for a system station, the event or time it runs. whatHappens: plain words. covers: [{stepId, coverage full|partial, part (required for partial: which part)}] the business steps it covers. reads: [{recordId? or record (a name), detail}] records it reads from earlier flows or stations. checks: [{text, source map|proposal, stepId?, appMark?, appNote?}] what Wassel refuses or warns about; proposal = no source in the map (pass a check's appMark and appNote back to keep its comparison). screenIdea: the screen in words (add a picture or HTML mockup with upload_file, ownerKind station). thenStates: ids of this flow's states it moves to; thenNote: what else changes; notify: who is told. appExtras: what the app has here that the flow does not (when comparing). fields: the whole list of its fields in order (each like save_field; send an existing field's id to keep it — a field sent without an id but with the name of one of the station's fields IS that field; a field left out is deleted). A check resent with the same words and source keeps its comparison with the app unless appMark is sent. Lists replace when given.", inputSchema: obj({ id, flowId: id, after: text('A station id of the same flow'), title: text('2-200 characters'),
    executor: { type: 'string', enum: ['user', 'system', 'external'], description: 'user = system user (an office employee with a Wassel account), system = Wassel on its own, external = external party' },
    role: text('Who does it'), place: { type: 'string', enum: ['phone', 'desk', 'both'] }, runsWhen: text('For a system station: when it runs'), whatHappens: text('What happens, plainly'),
    covers: items({ stepId: text('A business step'), coverage: { type: 'string', enum: ['full', 'partial'] }, part: text('Which part, for partial') }, ['stepId'], 'Business steps it covers'),
    reads: items({ recordId: text('A record of any flow'), record: text('Its name, when the flow does not exist yet'), detail: text('What it takes from it') }, [], 'Records it reads'),
    checks: items({ text: text('The check'), source: { type: 'string', enum: ['map', 'proposal'] }, stepId: text('The step it comes from, for map'),
      appMark: { type: 'string', enum: ['exists', 'differs', 'missing'] }, appNote: text('How it is in the app'),
      removedStep: text('As read: a step since removed from the map') }, ['text', 'source'], 'Checks'),
    screenIdea: text('The screen idea in words'), thenStates: strings('State ids of this flow\'s records'), thenNote: text('What else changes after it'), notify: text('Who is told'),
    appExtras: text('What the app has here that the flow does not'),
    fields: items({ id, ...fieldProps }, ['name'], 'Its fields in order (replaces the list)'), version }) },
  { name: 'delete_station', op: 'station.delete', write: true, description: 'Delete a station with its fields and screen file; the others are renumbered and its questions keep their words.', inputSchema: obj({ id }, ['id']) },
  { name: 'order_stations', op: 'stations.order', write: true, description: "Put a flow's stations in order from the first; stations not named keep their order after them. Stations are numbered 1..n.", inputSchema: obj({ flowId: id, ids: strings('Station ids, first first') }, ['flowId', 'ids']) },
  { name: 'save_field', op: 'field.save', write: true, description: "Create one field on a station (stationId, name, need, origin, and a reason: reasonStepId and/or reason, or proposal true; after = a field it follows) or change one (id; keys left out keep their value). conditional needs condition. The reason may be a step in any process, not only the ones the station covers.", inputSchema: obj({ id, stationId: id, after: text('A field id of the same station'), ...fieldProps, version }) },
  { name: 'delete_field', op: 'field.delete', write: true, description: 'Delete a field from its station.', inputSchema: obj({ id }, ['id']) },
  { name: 'save_flow_question', op: 'question.save', write: true, description: "Add an open question the flow brings up (flowId, text) or change one (id): stationIds it concerns, stepIds (business steps it concerns: an uncovered step a question cites counts as left out on purpose, not as a gap), outsideMap true when it comes from outside the business map, askOf product (the product owner) or operator (someone running the work in an office), answer once they answer it (empty reopens it). Each question keeps the flow's stage when it was raised (raisedStage). Questions are numbered per flow and numbers are never reused; never guess an answer.", inputSchema: obj({ id, flowId: id, text: text('The question'), stationIds: strings('Station ids of the same flow'), stepIds: strings('Business step ids (any process)'), outsideMap: { type: 'boolean' }, askOf: { type: ['string', 'null'], enum: ['product', 'operator', null] }, answer: text('The answer, when given'), version }) },
  { name: 'delete_flow_question', op: 'question.delete', write: true, description: 'Delete an open question (its number is not reused).', inputSchema: obj({ id }, ['id']) },
  { name: 'mark_in_app', op: 'mark.set', write: true, description: "When the flow is compared with the app: mark a station, a field or a station's check exists (already there), differs (there but done differently; say how in note) or missing; null clears it. For a check, id is its station's id and index its place in the station's checks (1 = first). Read the app's code for this, never guess. What the app has that the flow does not goes in the station's appExtras (save_station).", inputSchema: obj({ kind: { type: 'string', enum: ['station', 'field', 'check'] }, id, index: { type: 'number', description: 'For a check: 1 = the first' }, mark: appMark, note: text('Where it is, or how it differs'), version }, ['kind', 'id', 'mark']) },
  { name: 'open_station_ticket', op: 'station.ticket', write: true, description: "Open a development ticket from a station, in the flow's workspace: it concerns the station and the business steps it covers in that workspace, so it also shows on the business map. title is one line; problem and checkText optional.", inputSchema: obj({ stationId: id, title: text('3-200 characters'), problem: text('What is wrong or needed'), checkText: text('How to check it is fixed') }, ['stationId', 'title']) },
  { name: 'link_station_ticket', op: 'station.link_ticket', write: true, description: "Link an existing development ticket of the flow's workspace to a station (ticketId or number), or unlink it (remove true).", inputSchema: obj({ stationId: id, ticketId: id, number: { type: 'number' }, remove: { type: 'boolean' } }, ['stationId']) },
].map((tool) => ({ ...tool, flows: true }));
TOOLS.push(...FLOW_TOOLS);

const byName = new Map(TOOLS.map((tool) => [tool.name, tool]));

export class HqDevError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** The database's refusal code from a PostgREST error ("invalid_title", "permission_required", ...). */
export function refusalCode(error) {
  const message = String(error?.message ?? '');
  const match = /^([a-z][a-z0-9_]{2,60})$/.exec(message.trim());
  return match ? match[1] : 'failed';
}

/** Arguments of a tool call, keeping only the keys its schema names. */
export function toolArguments(tool, args) {
  if (args == null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new HqDevError('invalid_arguments');
  const allowed = Object.keys(tool.inputSchema.properties ?? {});
  return Object.fromEntries(Object.entries(args).filter(([key]) => allowed.includes(key)));
}

const SAFE_NAME = /[^A-Za-z0-9._-]+/g;
/** A stored file name: letters, digits, dot, dash and underscore, at most 120 characters, extension kept. */
export function storedName(name) {
  const raw = String(name ?? '').normalize('NFKD');
  const dot = raw.lastIndexOf('.');
  const ext = dot > 0 ? raw.slice(dot + 1).replace(/[^A-Za-z0-9]+/g, '').slice(0, 10).toLowerCase() : '';
  const base = (dot > 0 ? raw.slice(0, dot) : raw).replace(SAFE_NAME, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'file';
  return ext ? `${base}.${ext}` : base;
}

/** The largest base64 text an upload of MAX_UPLOAD_BYTES takes. */
export const MAX_UPLOAD_BASE64 = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;

/** Decodes and checks an upload's base64 body: a file over the limit is file_too_large, anything unreadable invalid_data. */
export function decodeUpload(data) {
  if (typeof data !== 'string' || !data.length) throw new HqDevError('invalid_data');
  const body = data.replace(/^data:[^;,]+;base64,/, '').replace(/\s+/g, '');
  if (body.length > MAX_UPLOAD_BASE64) throw new HqDevError('file_too_large', 413);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new HqDevError('invalid_data');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  if (!bytes.length) throw new HqDevError('invalid_data');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new HqDevError('file_too_large', 413);
  return bytes;
}

/** The transcriber's request: language detected first (null), Arabic on the retry. */
export function wizperRequest(audioUrl, language = null) {
  return { audio_url: audioUrl, task: 'transcribe', chunk_level: 'segment', version: '3', language };
}

/**
 * The transcriber's answer as text. Returns { text } or { retryArabic: true } when auto-detect heard another
 * language in a clip that came back empty (the same rule as the worker's lane: a short Najdi clip can be detected
 * as another language).
 */
export function wizperText(answer, language) {
  const raw = String(answer?.text ?? '').trim();
  const inferred = answer?.languages ?? answer?.inferred_languages;
  const misfire = language === null && Array.isArray(inferred) && inferred[0] && !['ar', 'en'].includes(inferred[0]);
  if (language === null && (!raw || misfire)) return { retryArabic: true };
  return { text: misfire ? '' : raw };
}

/** The job id kept on the source: which language it asked for, then fal's request id. */
export const jobKey = (language, requestId) => `${language ?? 'auto'}:${requestId}`;
export function parseJobKey(value) {
  const match = /^(auto|ar):([A-Za-z0-9-]{8,100})$/.exec(String(value ?? ''));
  return match ? { language: match[1] === 'ar' ? 'ar' : null, requestId: match[2] } : null;
}

const rpcResult = (rpcId, result) => ({ jsonrpc: '2.0', id: rpcId, result });
const rpcError = (rpcId, code, message) => ({ jsonrpc: '2.0', id: rpcId ?? null, error: { code, message } });

/**
 * One MCP message (or a batch). `deps.run(op, args)` runs a development-space operation as the token's operator,
 * `deps.runGoals(op, args)` a goals operation, `deps.runFlows(op, args)` a Wassel map operation;
 * `deps.special[name](args)` runs upload, fileUrl, deleteFile or transcribe. Returns the reply, or null for a
 * notification.
 */
export async function handleMcp(message, deps) {
  if (Array.isArray(message)) {
    const replies = (await Promise.all(message.map((item) => handleMcp(item, deps)))).filter(Boolean);
    return replies.length ? replies : null;
  }
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id, -32600, 'Invalid request');
  }
  const { id: rpcId, method, params } = message;
  const notification = rpcId === undefined;
  if (notification) return null;
  if (method === 'initialize') {
    return rpcResult(rpcId, {
      protocolVersion: MCP_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : MCP_PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions: 'Wassel HQ development space: per workspace, the sources gathered (competitors, people met, interviews, reports, files, links), the business processes with their steps, the app screens each step uses, and the development tickets. Read before writing; a process is trusted only once a real operator confirmed it. A process has a map stage (mapping, or mapped once its map is enough to draft a flow from). The Wassel map holds flows: how the work should run inside Wassel, drafted from the business map only (never from the app), one flow covering one or more processes, made of stations with their fields; every field and check says why (a step of the map, in any process) or is marked a proposal, and what the map does not settle becomes an open question, never a guess. The work after the map moves on the flow\'s stage (set_flow_stage); change stages only with the person\'s agreement. Development goals: at the start of a working session call list_goals with person "me" and tell the person which of their goals are quiet, late or stuck; for someone who manages goals (canManage), also name the goals ready to check, the drafts waiting for their confirmation, and the open new asks. Keep the work on the person\'s "now" goals: if they start on something outside them, say so and offer capture_ask (a new request) or an update outside the goals. When something new is asked on WhatsApp or in a meeting, offer capture_ask instead of starting on it. At the end of the day, offer to write the daily update for each goal they worked on (and work outside the goals): draft it from what they did, show it, and post_goal_update only after they agree. You act as the operator whose token this is, and every change is recorded in the HQ change log.',
    });
  }
  if (method === 'ping') return rpcResult(rpcId, {});
  if (method === 'tools/list') {
    return rpcResult(rpcId, {
      tools: TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: !tool.write, destructiveHint: /^delete_/.test(tool.name), openWorldHint: false },
      })),
    });
  }
  if (method === 'tools/call') {
    const tool = byName.get(params?.name);
    if (!tool) return rpcError(rpcId, -32602, `Unknown tool: ${String(params?.name)}`);
    try {
      const args = toolArguments(tool, params?.arguments);
      const value = tool.special ? await deps.special[tool.special](args)
        : tool.goals ? await deps.runGoals(tool.op, args)
        : tool.flows ? await deps.runFlows(tool.op, args)
        : await deps.run(tool.op, args);
      return rpcResult(rpcId, { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: { result: value } });
    } catch (error) {
      const code = error instanceof HqDevError ? error.code : refusalCode(error);
      return rpcResult(rpcId, { isError: true, content: [{ type: 'text', text: `Refused: ${code}` }] });
    }
  }
  return rpcError(rpcId, -32601, `Method not found: ${method}`);
}
