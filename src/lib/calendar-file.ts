type CalendarEvent = { uid: string; title: string; start: string; end?: string };

const encoder = new TextEncoder();

function escapeText(text: string) {
  return text.replaceAll("\\", "\\\\").replace(/\r\n?|\n/g, "\\n")
    .replace(/[,;]/g, "\\$&").replace(/[\x00-\x09\x0B-\x1F\x7F]/g, "");
}

function foldLine(value: string) {
  if (encoder.encode(value).length <= 75) return value;
  let line = "";
  let size = 0;
  for (const char of value) {
    const width = encoder.encode(char).length;
    if (size + width > 75) {
      line += "\r\n ";
      size = 1;
    }
    line += char;
    size += width;
  }
  return line;
}

function utc(value: string) {
  return new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

function dateLine(property: string, value: string) {
  return value.length === 10 ? `${property};VALUE=DATE:${value.replaceAll("-","")}` : `${property}:${utc(value)}`;
}

export function calendarFile(events: CalendarEvent[], generatedAt = new Date().toISOString()) {
  const stamp = utc(generatedAt);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ScholarOS//Deadlines and Exams//EN", "CALSCALE:GREGORIAN"];
  for (const event of events) {
    lines.push("BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${stamp}`, dateLine("DTSTART",event.start));
    if (event.end) lines.push(dateLine("DTEND",event.end));
    lines.push(`SUMMARY:${escapeText(event.title)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
