import type { AppNotification } from "../../services/notifications";
import { formatClaimDate } from "../../utils/format";
import { studentText, type StudentLanguage } from "./studentLanguage";

const titles: Readonly<Record<string, string>> = {
  "Request Approved": "Naaprubahan ang kahilingan",
  "Reservation Approved": "Naaprubahan ang reserbasyon",
  "Request Declined": "Tinanggihan ang kahilingan",
  "Reservation Declined": "Tinanggihan ang reserbasyon",
  "Request Processing": "Pinoproseso ang kahilingan",
  "Reservation Processing": "Pinoproseso ang reserbasyon",
  "Document Request Ready": "Maaari nang kunin ang dokumento",
  "Reservation Ready": "Maaari nang kunin ang nakareserbang gamit",
  "Transaction Completed": "Nakumpleto ang transaksiyon",
  "Request Cancelled": "Kinansela ang kahilingan",
  "Reservation Cancelled": "Kinansela ang reserbasyon",
  "Reservation Expired": "Nag-expire ang reserbasyon",
  "Request Rescheduled": "Binago ang iskedyul ng kahilingan",
  "Reservation Rescheduled": "Binago ang iskedyul ng reserbasyon",
  "Document request rescheduled": "Binago ang iskedyul ng pagkuha ng dokumento",
  "Claiming schedule assigned": "Naitakda na ang iskedyul ng pagkuha",
  "Group Document Request": "Pangkatang kahilingan para sa dokumento",
  "Group Request Accepted": "Tinanggap ang pangkatang kahilingan",
  "Group Request Declined": "Tinanggihan ang pangkatang kahilingan",
};

const messagePatterns: [pattern: RegExp, translate: (...parts: string[]) => string][] = [
  [/^Your (.+) (request|reservation) has been approved\.$/, (label, kind) => `Naaprubahan na ang iyong ${transactionLabel(kind, label)}.`],
  [/^Your (.+) (request|reservation) was declined\. Check your messages or contact the office for details\.$/, (label, kind) => `Tinanggihan ang iyong ${transactionLabel(kind, label)}. Tingnan ang mga mensahe o makipag-ugnayan sa tanggapan para sa mga detalye.`],
  [/^Your (.+) (request|reservation) is now being processed\.$/, (label, kind) => `Pinoproseso na ang iyong ${transactionLabel(kind, label)}.`],
  [/^Your (.+) (request|reservation) is ready for pickup\.$/, (label) => `Maaari mo nang kunin ang ${studentText("fil", label)}.`],
  [/^Your (document transaction|item reservation) has been completed successfully\.$/, (kind) => kind === "document transaction" ? "Nakumpleto na ang iyong transaksiyon para sa dokumento." : "Nakumpleto na ang iyong reserbasyon ng gamit."],
  [/^Your (.+) (request|reservation) was cancelled by the office\.$/, (label, kind) => `Kinansela ng tanggapan ang iyong ${transactionLabel(kind, label)}.`],
  [/^Your reservation (.+) expired because it wasn't paid within (\d+) hours\. The items went back to stock\.$/, (id, hours) => `Nag-expire ang iyong reserbasyon ${id} dahil hindi ito nabayaran sa loob ng ${hours} na oras. Ibinalik sa stock ang mga gamit.`],
  [/^You cancelled your (.+) (document request|item reservation) \((.+)\)\.$/, (label, kind, id) => `Kinansela mo ang iyong ${transactionLabel(kind, label)} (${id}).`],
  [/^Your (.+) (document request|item reservation) \((.+)\) moved to (.+)\.$/, (label, kind, id, schedule) => `Inilipat sa ${schedule} ang iskedyul ng iyong ${transactionLabel(kind, label)} (${id}).`],
  [/^Your document request (.+) has a claiming schedule: (\d{4}-\d{2}-\d{2}) \((.+)\)\.$/, (id, date, time) => `Naitakda na ang pagkuha para sa kahilingang ${id}: ${formatClaimDate(date, "fil-PH")} (${time}).`],
  [/^(.+) has added you to a (.+) group request\.$/, (name, label) => `Isinama ka ni ${name} sa pangkatang kahilingan para sa ${studentText("fil", label)}.`],
  [/^(.+) (accepted|declined) your (.+) group request\.$/, (name, response, label) => `${response === "accepted" ? "Tinanggap" : "Tinanggihan"} ni ${name} ang iyong pangkatang kahilingan para sa ${studentText("fil", label)}.`],
  [/^(.+) sent you a message about (.+)\.$/, (name, subject) => `Nagpadala sa iyo ng mensahe si ${name} tungkol sa ${studentText("fil", subject)}.`],
  [/^(.+) sent you a message\.$/, (name) => `Nagpadala sa iyo ng mensahe si ${name}.`],
];

function transactionLabel(kind: string, label: string): string {
  return `${kind.endsWith("request") ? "kahilingan" : "reserbasyon"} para sa ${studentText("fil", label)}`;
}

export function studentNotificationCopy(
  { title, message }: Pick<AppNotification, "title" | "message">,
  language: StudentLanguage
): { title: string; message: string } {
  if (language === "en") return { title, message };

  const office = /^Message from (.+)$/.exec(title)?.[1];
  if (!office && !Object.prototype.hasOwnProperty.call(titles, title)) return { title, message };

  const translatedTitle = office ? `Mensahe mula sa ${studentText("fil", office)}` : titles[title];
  for (const [pattern, translate] of messagePatterns) {
    const parts = pattern.exec(message);
    if (parts) return { title: translatedTitle, message: translate(...parts.slice(1)) };
  }

  return { title: translatedTitle, message };
}
