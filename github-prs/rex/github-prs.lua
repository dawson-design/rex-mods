-- Written by github-prs when you clicked "Add". To undo it, delete this file and the
-- require("github-prs") line in init.lua, then run: rex config reload

local LABEL = "GitHub PRs"

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.github-prs", { command = { "github-prs" }, detect = true })

rex.action{
  name = "github_prs",
  title = LABEL,
  description = "Go to your list of GitHub PRs, or open it",
  keywords = "pull requests reviews",
  run = function()
    local view, err = rex.session.view{}
    if err ~= nil then error(err, 0) end
    for _, window in ipairs(view.windows or {}) do
      if window.label == LABEL then
        local _, failed = rex.session.focus_window{ window_id = window.window_id }
        if failed ~= nil then error(failed, 0) end
        return
      end
    end
    local _, failed = rex.session.new_window{
      window_label = LABEL,
      layout = rex.layout.block{
        flavor = "com.superlogical.terminal.shell",
        options = { command = { "github-prs" }, interactive = true },
      },
    }
    if failed ~= nil then error(failed, 0) end
  end,
}
