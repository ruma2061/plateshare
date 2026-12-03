const slots = ['breakfast', 'lunch', 'dinner'];
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const dayMs = 86400000;

function validDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

function offset(date, days) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().split('T')[0];
}

function monday(date) {
  return offset(date, -((new Date(date).getUTCDay() + 6) % 7));
}

function monthStart(date, step) {
  const value = new Date(date);
  value.setUTCMonth(value.getUTCMonth() + step, 1);
  return value.toISOString().split('T')[0];
}

const formatter = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

function period(date, view) {
  const month = view === 'month';
  const start = month ? monthStart(date, 0) : view === 'week' ? monday(date) : date;
  const length = view === 'day' ? 1 : 7;
  const next = month ? monthStart(start, 1) : offset(start, length);
  const previous = month ? monthStart(start, -1) : offset(start, -length);
  const end = validDate(next) ? offset(next, -1) : '9999-12-31';
  const days = [];
  for (let day = start; day <= end && validDate(day); day = offset(day, 1)) {
    const value = new Date(day);
    days.push({ date: day, number: value.getUTCDate(), weekday: weekdays[(value.getUTCDay() + 6) % 7] });
  }
  return {
    start, end, days,
    label: month
      ? new Date(start).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : formatter.formatRange(new Date(start), new Date(end)),
    weekdays,
    leading: month && Array((new Date(start).getUTCDay() + 6) % 7).fill(null),
    trailing: month && Array((7 - new Date(end).getUTCDay()) % 7).fill(null),
    previous: validDate(previous) && previous,
    next: validDate(next) && next,
  };
}

module.exports = { validDate, offset, monday, period, slots };
