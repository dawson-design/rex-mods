-- Written by github-prs when you clicked "Add". Each new version of the list writes this file
-- again when it starts. If you've changed it, the old file is first saved beside it as
-- github-prs.lua.bak, or as .2.bak and so on when that holds earlier changes. To undo adding the
-- list, delete this file and the require("github-prs") line in init.lua, then run:
-- rex config reload

local LABEL = "GitHub PRs"

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.github-prs", { command = { "github-prs" }, detect = true })

local function check(_, err)
  if err ~= nil then error(err, 0) end
end

-- The list's tab in a session's view, or nil.
local function list_tab(view)
  for _, window in ipairs(view.windows or {}) do
    if window.label == LABEL then return window.window_id end
  end
end

-- Another session's view, or nil. A connection reads only the sessions it's attached to. An
-- app's reads them all, but rex do's only the one it runs in, so it attaches to the others,
-- when it can.
local function view_of(session_id)
  local view = rex.session.view{ session_id = session_id }
  if view ~= nil then return view end
  local ok, attached = pcall(rex.call, "session.attach", { session_id = session_id })
  if ok and attached then return rex.session.view{ session_id = session_id } end
end

-- The list's tab in a session other than this one, and that session, or nil. A session that
-- can't be read, as when it closes while it's looked at, is passed over. A Rex without rex.call
-- or session.list can't list its sessions, so none are looked at, and the list opens in this
-- one. Any other failure to list them is an error, so a second list doesn't open in its place.
local function list_elsewhere(here)
  if rex.call == nil then return nil end
  local list, err = rex.call("session.list")
  if err ~= nil and tostring(err):find("code=method_not_found", 1, true) then return nil end
  check(list, err)
  for _, session in ipairs(list.sessions or {}) do
    if session.session_id ~= here then
      local view = view_of(session.session_id)
      local window_id = view and list_tab(view)
      if window_id then return window_id, session.session_id end
    end
  end
end

-- Makes the tab its session's active one, then asks the app that ran the action to show it.
-- Run from the command line it doesn't ask, because rex do fails when no app takes the request.
-- In a script with no app attached, rex.client.queue raises an error, and a Rex without it has
-- nothing to ask, so neither stops the tab becoming active.
local function go_to(ctx, window_id, session_id)
  check(rex.session.focus_window{ session_id = session_id, window_id = window_id })
  if ctx and ctx.origin == "api" then return end
  pcall(function()
    rex.client.queue("session.select", { session_id = session_id, window_id = window_id })
  end)
end

-- Opens the list in the session the action ran in, named, since rex do has attached to others.
local function open_list(session_id)
  check(rex.session.new_window{
    session_id = session_id,
    window_label = LABEL,
    layout = rex.layout.block{
      flavor = "com.superlogical.terminal.shell",
      options = { command = { "github-prs" }, interactive = true },
    },
  })
end

rex.action{
  name = "github_prs",
  title = LABEL,
  description = "Go to your list of GitHub PRs, or open it",
  keywords = "pull requests reviews",
  run = function(ctx)
    local view, err = rex.session.view{}
    if err ~= nil then error(err, 0) end
    local here = list_tab(view)
    if here then return check(rex.session.focus_window{ window_id = here }) end
    local window_id, session_id = list_elsewhere(view.session_id)
    if window_id then return go_to(ctx, window_id, session_id) end
    open_list(view.session_id)
  end,
}
