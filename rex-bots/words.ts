// Schedules and times in plain words.

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// "Fri Dec 04 09:00"
export const when = (date: Date) =>
  `${date.toString().slice(0, 10)} ${date.toString().slice(16, 21)}`;

// "Weekdays at 09:00", or null when a schedule has no short description.
export function scheduleInWords(schedule: string) {
  const [minute = "", hours = "", day, month, weekday = ""] = schedule.trim().split(/\s+/);
  if (day !== "*" || month !== "*") return null;
  if (hours === "*") return weekday === "*" ? repeatInWords(minute) : null;
  const days = daysInWords(weekday);
  if (!days || !/^\d+$/.test(minute) || !/^\d+(,\d+)*$/.test(hours)) return null;
  const times = hours
    .split(",")
    .map((hour) => `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`);
  return `${days} at ${times.join(", ")}`;
}

// What a bot's row says about its schedule, which is nothing when it has no short description.
export const scheduleShown = (schedule: string) => scheduleInWords(schedule) ?? "";

function repeatInWords(minute: string) {
  if (/^\d+$/.test(minute)) return "Every hour";
  const step = Number(minute.match(/^\*\/(\d+)$/)?.[1]);
  return step > 1 && step < 60 && 60 % step === 0 ? `Every ${step} minutes` : null;
}

function daysInWords(weekday: string) {
  if (weekday === "*") return "Every day";
  if (weekday === "1-5") return "Weekdays";
  if (!/^[0-7](,[0-7])*$/.test(weekday)) return null;
  return weekday
    .split(",")
    .map((day) => DAYS[Number(day)])
    .join(", ");
}
