import { useEffect, useMemo, useState } from "react";

import {
  collection,
  onSnapshot,
  Timestamp,
} from "firebase/firestore";

import { db } from "../../../firebase";
import { DOCUMENTS } from "../../constants/documents";

import "./ReportsAnalytics.css";

/* =====================================================
   TYPES
===================================================== */

type PeriodKey = "7" | "30" | "month" | "year";

type Range = {
  start: number;
  end: number;
  prevStart: number;
  prevEnd: number;
  unit: "day" | "month";
  buckets: number;
  label: string;
  prevLabel: string;
};

type RequestItem = {
  id: string;
  requestId: string;
  status: string;
  createdMs: number;
};

type ReservationItem = {
  id: string;
  reservationId: string;
  status: string;
  createdMs: number;
  embedded: Record<string, unknown>[];
};

type Ranked = {
  name: string;
  count: number;
};

type StudentChartProps = {
  title: string;
  items: Ranked[];
  color?: string;
};

type Comparison = {
  current: number;
  previous: number;
};

type TrendSeries = {
  name: string;
  values: number[];
  total: number;
};

type TrendLineChartProps = {
  title: string;
  subtitle: string;
  series: TrendSeries[];
  labels: string[];
  labelEvery: number;
};

const TREND_COLORS = [
  "#4779a8",
  "#668b78",
  "#a17d64",
  "#8b7ca8",
  "#c18b55",
];

function TrendLineChart({
  title,
  subtitle,
  series,
  labels,
  labelEvery,
}: TrendLineChartProps) {
  const width = 700;
  const height = 240;
  const left = 38;
  const right = 16;
  const top = 18;
  const bottom = 42;

  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const maxValue = Math.max(
    1,
    ...series.flatMap((item) => item.values)
  );

  const x = (index: number) =>
    left +
    (labels.length <= 1
      ? plotWidth / 2
      : (index / (labels.length - 1)) * plotWidth);

  const y = (value: number) =>
    top + plotHeight - (value / maxValue) * plotHeight;

  return (
    <div className="trend-chart">
      <div className="report-card-header">
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>

      {series.length === 0 ? (
        <p className="reports-empty">
          No data available for this period.
        </p>
      ) : (
        <>
          <div className="trend-chart-scroll">
            <svg
              className="trend-chart-svg"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`${title} line graph`}
            >
              {[0, 1, 2, 3, 4].map((step) => {
                const value = (maxValue / 4) * step;
                const yPosition = y(value);

                return (
                  <g key={step}>
                    <line
                      x1={left}
                      y1={yPosition}
                      x2={width - right}
                      y2={yPosition}
                      className="trend-grid-line"
                    />
                    <text
                      x={left - 8}
                      y={yPosition + 4}
                      textAnchor="end"
                      className="trend-axis-label"
                    >
                      {Math.round(value)}
                    </text>
                  </g>
                );
              })}

              {labels.map((label, index) =>
                index % labelEvery === 0 ||
                index === labels.length - 1 ? (
                  <text
                    key={`${label}-${index}`}
                    x={x(index)}
                    y={height - 12}
                    textAnchor="middle"
                    className="trend-axis-label"
                  >
                    {label}
                  </text>
                ) : null
              )}

              {series.map((item, seriesIndex) => {
                const color =
                  TREND_COLORS[
                    seriesIndex % TREND_COLORS.length
                  ];

                const points = item.values
                  .map(
                    (value, index) =>
                      `${x(index)},${y(value)}`
                  )
                  .join(" ");

                return (
                  <g key={item.name}>
                    <polyline
                      points={points}
                      fill="none"
                      stroke={color}
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="trend-line"
                    />

                    {item.values.map((value, index) => (
                      <circle
                        key={index}
                        cx={x(index)}
                        cy={y(value)}
                        r="3.5"
                        fill={color}
                        className="trend-point"
                      >
                        <title>
                          {`${item.name}: ${value} on ${labels[index]}`}
                        </title>
                      </circle>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="trend-legend">
            {series.map((item, index) => (
              <div key={item.name} className="trend-legend-item">
                <span
                  className="trend-legend-dot"
                  style={{
                    backgroundColor:
                      TREND_COLORS[
                        index % TREND_COLORS.length
                      ],
                  }}
                />
                <span>{item.name}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* =====================================================
   CHART COMPONENTS
===================================================== */

function StudentDistributionChart({
  title,
  items,
  color = "#4779a8",
}: StudentChartProps) {
  const maxCount = Math.max(...items.map((item) => item.count), 1);

  return (
    <div className="report-chart-card student-distribution-card">
      <div className="report-card-header">
        <h2>{title}</h2>
        <p>Number of students by category</p>
      </div>

      {items.length === 0 ? (
        <p className="reports-empty">No student data available.</p>
      ) : (
        <div className="student-bar-chart">
          {items.map((item) => (
            <div className="student-bar-row" key={item.name}>
              <div className="student-bar-label">
                <span title={item.name}>{item.name}</span>
                <strong>{item.count}</strong>
              </div>

              <div
                className="student-bar-track"
                role="img"
                aria-label={`${item.name}: ${item.count} students`}
              >
                <div
                  className="student-bar-fill"
                  style={{
                    width: `${(item.count / maxCount) * 100}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- DOUGHNUT CHART ---------- */

const DOUGHNUT_COLORS = [
  "#4779a8",
  "#668b78",
  "#a17d64",
  "#8b7ca8",
  "#527e91",
  "#c18b55",
  "#7586aa",
  "#6b9b9b",
];

function StudentDoughnutChart({
  title,
  items,
}: StudentChartProps) {
  const total = items.reduce((sum, item) => sum + item.count, 0);

  let currentPercentage = 0;

  const gradientParts = items.map((item, index) => {
    const percentage =
      total > 0 ? (item.count / total) * 100 : 0;

    const start = currentPercentage;
    const end = currentPercentage + percentage;

    currentPercentage = end;

    return `${DOUGHNUT_COLORS[index % DOUGHNUT_COLORS.length]} ${start}% ${end}%`;
  });

  const gradient =
    total > 0
      ? `conic-gradient(${gradientParts.join(", ")})`
      : "#e5e7eb";

  return (
    <div className="report-chart-card student-distribution-card">
      <div className="report-card-header">
        <h2>{title}</h2>
        <p>Number of students by category</p>
      </div>

      {items.length === 0 || total === 0 ? (
        <p className="reports-empty">No student data available.</p>
      ) : (
        <div className="student-doughnut-layout">
          <div
            className="student-doughnut"
            style={{ background: gradient }}
            role="img"
            aria-label={`${title}, ${total} students in total`}
          >
            <div className="student-doughnut-center">
              <strong>{total}</strong>
              <span>Students</span>
            </div>
          </div>

          <div className="student-doughnut-legend">
            {items.map((item, index) => {
              const percentage = (item.count / total) * 100;

              return (
                <div
                  className="student-doughnut-legend-item"
                  key={item.name}
                >
                  <span
                    className="student-doughnut-dot"
                    style={{
                      backgroundColor:
                        DOUGHNUT_COLORS[
                          index % DOUGHNUT_COLORS.length
                        ],
                    }}
                  />

                  <span className="student-doughnut-label">
                    {item.name}
                  </span>

                  <strong>{item.count}</strong>

                  <small>{percentage.toFixed(1)}%</small>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* =====================================================
   HELPERS
===================================================== */

const DAY = 24 * 60 * 60 * 1000;

const PERIOD_OPTIONS: {
  value: PeriodKey;
  label: string;
}[] = [
  { value: "30", label: "Last 30 Days" },
  { value: "7", label: "Last 7 Days" },
  { value: "month", label: "This Month" },
  { value: "year", label: "This Year" },
];

const IN_PROGRESS = [
  "APPROVED",
  "PROCESSING",
  "READY_FOR_PICKUP",
  "RESCHEDULED",
];

const DOCUMENT_NAMES = new Map<string, string>(
  DOCUMENTS.map((item) => [item.id, item.name])
);

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toMillis = (value: unknown): number =>
  value instanceof Timestamp ? value.toMillis() : 0;

const startOfDay = (ms: number) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/* ---------- YEAR LEVEL NORMALIZATION ---------- */

function normalizeYearLevel(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  const aliases: Record<string, string> = {
    "1": "1st Year",
    "1st": "1st Year",
    "1styear": "1st Year",
    "1styearlevel": "1st Year",
    first: "1st Year",
    firstyear: "1st Year",
    firstyearlevel: "1st Year",
    freshman: "1st Year",

    "2": "2nd Year",
    "2nd": "2nd Year",
    "2ndyear": "2nd Year",
    "2ndyearlevel": "2nd Year",
    second: "2nd Year",
    secondyear: "2nd Year",
    secondyearlevel: "2nd Year",
    sophomore: "2nd Year",

    "3": "3rd Year",
    "3rd": "3rd Year",
    "3rdyear": "3rd Year",
    "3rdyearlevel": "3rd Year",
    third: "3rd Year",
    thirdyear: "3rd Year",
    thirdyearlevel: "3rd Year",
    junior: "3rd Year",

    "4": "4th Year",
    "4th": "4th Year",
    "4thyear": "4th Year",
    "4thyearlevel": "4th Year",
    fourth: "4th Year",
    fourthyear: "4th Year",
    fourthyearlevel: "4th Year",
    senior: "4th Year",

    "5": "5th Year",
    "5th": "5th Year",
    "5thyear": "5th Year",
    "5thyearlevel": "5th Year",
    fifth: "5th Year",
    fifthyear: "5th Year",
    fifthyearlevel: "5th Year",
  };

  return aliases[normalized] || value.trim();
}

function getRange(key: PeriodKey): Range {
  const now = new Date();
  const today = startOfDay(now.getTime());

  if (key === "7" || key === "30") {
    const days = Number(key);
    const start = today - (days - 1) * DAY;

    return {
      start,
      end: today + DAY,
      prevStart: start - days * DAY,
      prevEnd: start,
      unit: "day",
      buckets: days,
      label: `Last ${days} days`,
      prevLabel: `previous ${days} days`,
    };
  }

  if (key === "month") {
    const year = now.getFullYear();
    const month = now.getMonth();

    return {
      start: new Date(year, month, 1).getTime(),
      end: new Date(year, month + 1, 1).getTime(),
      prevStart: new Date(year, month - 1, 1).getTime(),
      prevEnd: new Date(year, month, 1).getTime(),
      unit: "day",
      buckets: new Date(year, month + 1, 0).getDate(),
      label: now.toLocaleDateString("en-PH", {
        month: "long",
        year: "numeric",
      }),
      prevLabel: "last month",
    };
  }

  const year = now.getFullYear();

  return {
    start: new Date(year, 0, 1).getTime(),
    end: new Date(year + 1, 0, 1).getTime(),
    prevStart: new Date(year - 1, 0, 1).getTime(),
    prevEnd: new Date(year, 0, 1).getTime(),
    unit: "month",
    buckets: 12,
    label: String(year),
    prevLabel: "last year",
  };
}

const inRange = (ms: number, start: number, end: number) =>
  ms >= start && ms < end;

function bucketIndex(ms: number, range: Range): number {
  if (range.unit === "month") return new Date(ms).getMonth();

  return Math.round((startOfDay(ms) - range.start) / DAY);
}

function bucketLabel(index: number, range: Range): string {
  if (range.unit === "month") {
    return new Date(2000, index, 1).toLocaleDateString("en-PH", {
      month: "short",
    });
  }

  const date = new Date(range.start + index * DAY);

  return range.buckets <= 7
    ? date.toLocaleDateString("en-PH", { weekday: "short" })
    : String(date.getDate());
}

function documentName(detail: Record<string, unknown>): string {
  const custom = text(detail.custom_document_name);
  if (custom) return custom;

  const type = text(detail.document_type);

  return DOCUMENT_NAMES.get(type.toLowerCase()) || type || "Document";
}

function topRanked(
  counts: Map<string, number>,
  size = 5
): Ranked[] {
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name)
    )
    .slice(0, size);
}

function changeText(
  { current, previous }: Comparison,
  prevLabel: string
): string {
  if (previous === 0) {
    return current === 0
      ? `No activity in this or the ${prevLabel}`
      : `New activity (none in the ${prevLabel})`;
  }

  const pct = ((current - previous) / previous) * 100;

  if (Math.abs(pct) < 0.05) return `No change from ${prevLabel}`;

  return `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct).toFixed(
    1
  )}% from ${prevLabel}`;
}

/** Stops spreadsheet apps from running cells that begin with = + - @ */
function csvCell(value: unknown): string {
  let cell = String(value ?? "");

  if (/^[=+\-@]/.test(cell)) {
    cell = `'${cell}`;
  }

  return `"${cell.replace(/"/g, '""')}"`;
}

/* =====================================================
   COMPONENT
===================================================== */

function ReportsAnalytics() {
  const [requests, setRequests] = useState<RequestItem[]>([]);

  const [requestDetails, setRequestDetails] = useState<
    Record<string, Record<string, unknown>[]>
  >({});

  const [reservations, setReservations] = useState<
    ReservationItem[]
  >([]);

  const [reservationDetails, setReservationDetails] = useState<
    Record<string, Record<string, unknown>[]>
  >({});

  const [activeStudents, setActiveStudents] = useState(0);

  const [studentAccounts, setStudentAccounts] = useState<
    Record<string, unknown>[]
  >([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState<PeriodKey>("30");

  /* ---------- LIVE DATA ---------- */

  useEffect(() => {
    let requestsReady = false;
    let reservationsReady = false;

    const done = () => {
      if (requestsReady && reservationsReady) {
        setLoading(false);
      }
    };

    const fail =
      (label: string) =>
      (e: { message: string }) => {
        setError(`Could not load ${label}: ${e.message}`);
        setLoading(false);
      };

    const unsubscribers = [
      onSnapshot(
        collection(db, "document_requests"),
        (snapshot) => {
          setRequests(
            snapshot.docs.map((item) => {
              const data = item.data();

              return {
                id: item.id,
                requestId: text(data.request_id) || item.id,
                status: text(data.status).toUpperCase(),
                createdMs:
                  toMillis(data.created_at) ||
                  toMillis(data.submitted_at),
              };
            })
          );

          setError("");
          requestsReady = true;
          done();
        },
        fail("document requests")
      ),

      onSnapshot(
        collection(db, "document_request_details"),
        (snapshot) => {
          const grouped: Record<
            string,
            Record<string, unknown>[]
          > = {};

          snapshot.docs.forEach((item) => {
            const data = item.data();
            const requestId = text(data.request_id);

            if (requestId) {
              (grouped[requestId] ||= []).push(data);
            }
          });

          setRequestDetails(grouped);
        },
        (e) =>
          console.error("Could not load request details:", e)
      ),

      onSnapshot(
        collection(db, "itemReservations"),
        (snapshot) => {
          setReservations(
            snapshot.docs.map((item) => {
              const data = item.data();

              return {
                id: item.id,
                reservationId:
                  text(data.reservationId) || item.id,
                status: text(data.status).toLowerCase(),
                createdMs: toMillis(data.createdAt),
                embedded: Array.isArray(data.items)
                  ? (data.items as Record<string, unknown>[])
                  : [],
              };
            })
          );

          setError("");
          reservationsReady = true;
          done();
        },
        fail("item reservations")
      ),

      onSnapshot(
        collection(db, "itemReservationDetails"),
        (snapshot) => {
          const grouped: Record<
            string,
            Record<string, unknown>[]
          > = {};

          snapshot.docs.forEach((item) => {
            const data = item.data();
            const reservationId = text(data.reservationId);

            if (reservationId) {
              (grouped[reservationId] ||= []).push(data);
            }
          });

          setReservationDetails(grouped);
        },
        (e) =>
          console.error("Could not load reservation items:", e)
      ),

      onSnapshot(
        collection(db, "accounts"),
        (snapshot) => {
          const students = snapshot.docs
            .map((item) => item.data())
            .filter((data) => data.role === "student");

          setStudentAccounts(students);

          setActiveStudents(
            students.filter(
              (student) =>
                text(student.status).toLowerCase() === "active"
            ).length
          );
        },
        (e) => console.error("Could not load accounts:", e)
      ),
    ];

    return () => unsubscribers.forEach((stop) => stop());
  }, []);

  /* ---------- STUDENT POPULATION ANALYTICS ---------- */

  const studentAnalytics = useMemo(() => {
    const countBy = (field: string): Ranked[] => {
      const counts = new Map<string, number>();

      studentAccounts.forEach((student) => {
        const rawValue = text(student[field]);

        const value = !rawValue
          ? "Not provided"
          : field === "yearLevel"
          ? normalizeYearLevel(rawValue)
          : rawValue;

        counts.set(value, (counts.get(value) || 0) + 1);
      });

      return Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort(
          (a, b) =>
            b.count - a.count || a.name.localeCompare(b.name)
        );
    };

    const total = studentAccounts.length;

    const active = studentAccounts.filter(
      (student) =>
        text(student.status).toLowerCase() === "active"
    ).length;

    const inactive = studentAccounts.filter(
      (student) =>
        text(student.status).toLowerCase() === "inactive"
    ).length;

    const completeAddress = studentAccounts.filter(
      (student) =>
        text(student.province) &&
        text(student.municipality) &&
        text(student.barangay)
    ).length;

    return {
      total,
      active,
      inactive,
      completeAddress,

      byYear: countBy("yearLevel"),
      byCollege: countBy("college"),
      byProgram: countBy("program"),
      byCampus: countBy("campus"),
      bySection: countBy("section"),
      bySemester: countBy("semester"),

      byProvince: countBy("province"),
      byMunicipality: countBy("municipality"),
      byBarangay: countBy("barangay"),
    };
  }, [studentAccounts]);

  /* ---------- REPORT NUMBERS ---------- */

  const report = useMemo(() => {
    const range = getRange(period);

    const inCurrent = (ms: number) =>
      inRange(ms, range.start, range.end);

    const inPrevious = (ms: number) =>
      inRange(ms, range.prevStart, range.prevEnd);

    const currentRequests = requests.filter((item) =>
      inCurrent(item.createdMs)
    );

    const currentReservations = reservations.filter((item) =>
      inCurrent(item.createdMs)
    );

    const isDone = (status: string) => status === "COMPLETED";
    const isClaimed = (status: string) => status === "claimed";

    const compare = (
      requestTest: (item: RequestItem) => boolean,
      reservationTest: (item: ReservationItem) => boolean
    ) => ({
      current:
        requests.filter(
          (item) => inCurrent(item.createdMs) && requestTest(item)
        ).length +
        reservations.filter(
          (item) =>
            inCurrent(item.createdMs) && reservationTest(item)
        ).length,

      previous:
        requests.filter(
          (item) => inPrevious(item.createdMs) && requestTest(item)
        ).length +
        reservations.filter(
          (item) =>
            inPrevious(item.createdMs) && reservationTest(item)
        ).length,
    });

    const requestComparison: Comparison = {
      current: currentRequests.length,
      previous: requests.filter((item) =>
        inPrevious(item.createdMs)
      ).length,
    };

    const reservationComparison: Comparison = {
      current: currentReservations.length,
      previous: reservations.filter((item) =>
        inPrevious(item.createdMs)
      ).length,
    };

    const completedComparison = compare(
      (item) => isDone(item.status),
      (item) => isClaimed(item.status)
    );

    // Requests per day or per month.
    const series = new Array<number>(range.buckets).fill(0);

    currentRequests.forEach((item) => {
      const index = bucketIndex(item.createdMs, range);

      if (index >= 0 && index < series.length) {
        series[index] += 1;
      }
    });

    // Request status breakdown.
    const statusCounts = {
      completed: currentRequests.filter((item) =>
        isDone(item.status)
      ).length,

      inProgress: currentRequests.filter((item) =>
        IN_PROGRESS.includes(item.status)
      ).length,

      pending: currentRequests.filter(
        (item) => item.status === "PENDING"
      ).length,

      closed: currentRequests.filter((item) =>
        ["DECLINED", "CANCELLED"].includes(item.status)
      ).length,
    };

    // Most requested documents and their counts per time bucket.
const documentCounts = new Map<string, number>();
const documentTrendCounts = new Map<string, number[]>();

currentRequests.forEach((item) => {
  const bucket = bucketIndex(item.createdMs, range);

  if (bucket < 0 || bucket >= range.buckets) return;

  (
    requestDetails[item.requestId] ||
    requestDetails[item.id] ||
    []
  ).forEach((detail) => {
    const name = documentName(detail);
    const quantity = num(detail.quantity) || 1;

    documentCounts.set(
      name,
      (documentCounts.get(name) || 0) + quantity
    );

    if (!documentTrendCounts.has(name)) {
      documentTrendCounts.set(
        name,
        new Array<number>(range.buckets).fill(0)
      );
    }

    const values = documentTrendCounts.get(name)!;
    values[bucket] += quantity;
  });
});

// Most reserved items and their counts per time bucket.
const itemCounts = new Map<string, number>();
const itemTrendCounts = new Map<string, number[]>();

currentReservations.forEach((item) => {
  const bucket = bucketIndex(item.createdMs, range);

  if (bucket < 0 || bucket >= range.buckets) return;

  const lines =
    item.embedded.length > 0
      ? item.embedded
      : reservationDetails[item.reservationId] || [];

  lines.forEach((line) => {
    const name = text(line.itemName) || "Item";
    const quantity = num(line.quantity) || 1;

    itemCounts.set(
      name,
      (itemCounts.get(name) || 0) + quantity
    );

    if (!itemTrendCounts.has(name)) {
      itemTrendCounts.set(
        name,
        new Array<number>(range.buckets).fill(0)
      );
    }

    const values = itemTrendCounts.get(name)!;
    values[bucket] += quantity;
  });
});

const toTrendSeries = (
  counts: Map<string, number[]>,
  totals: Map<string, number>
): TrendSeries[] =>
  topRanked(totals, 5).map((item) => ({
    name: item.name,
    values: counts.get(item.name) || [],
    total: item.count,
  }));

const documentTrends = toTrendSeries(
  documentTrendCounts,
  documentCounts
);

const itemTrends = toTrendSeries(
  itemTrendCounts,
  itemCounts
);

    return {
      range,
      requestComparison,
      reservationComparison,
      completedComparison,
      series,
      statusCounts,
      statusTotal: currentRequests.length,
      topDocuments: topRanked(documentCounts),
topItems: topRanked(itemCounts),
documentTrends,
itemTrends,
    };
  }, [
    period,
    requests,
    requestDetails,
    reservations,
    reservationDetails,
  ]);

  const { range } = report;

  const maxBar = Math.max(...report.series, 0);
  const labelEvery = range.buckets > 14 ? 5 : 1;

  const percent = (count: number) =>
    report.statusTotal === 0
      ? "0%"
      : `${Math.round(
          (count / report.statusTotal) * 100
        )}%`;

  /* ---------- EXPORT REPORT ---------- */

  const exportReport = () => {
    const rows: [string, string, string | number][] = [
      ["Period", range.label, ""],

      [
        "Summary",
        "Document requests",
        report.requestComparison.current,
      ],

      [
        "Summary",
        "Item reservations",
        report.reservationComparison.current,
      ],

      [
        "Summary",
        "Completed transactions",
        report.completedComparison.current,
      ],

      ["Summary", "Active students", activeStudents],

      ["Student Population", "Total Students", studentAnalytics.total],
      ["Student Population", "Active Students", studentAnalytics.active],
      ["Student Population", "Inactive Students", studentAnalytics.inactive],
      [
        "Student Population",
        "Complete Home Addresses",
        studentAnalytics.completeAddress,
      ],

      ...(
        [
          ["Year Level", studentAnalytics.byYear],
          ["College", studentAnalytics.byCollege],
          ["Program", studentAnalytics.byProgram],
          ["Campus", studentAnalytics.byCampus],
          ["Section", studentAnalytics.bySection],
          ["Semester", studentAnalytics.bySemester],
          ["Home Province", studentAnalytics.byProvince],
          ["City / Municipality", studentAnalytics.byMunicipality],
          ["Barangay", studentAnalytics.byBarangay],
        ] as [string, Ranked[]][]
      ).flatMap(([section, items]) =>
        items.map(
          (item): [string, string, number] => [
            section,
            item.name,
            item.count,
          ]
        )
      ),

      ["Request status", "Completed", report.statusCounts.completed],
      ["Request status", "In progress", report.statusCounts.inProgress],
      ["Request status", "Pending", report.statusCounts.pending],

      [
        "Request status",
        "Declined / cancelled",
        report.statusCounts.closed,
      ],

      ...report.series.map(
        (count, index): [string, string, number] => [
          "Requests over time",
          bucketLabel(index, range),
          count,
        ]
      ),

      ...report.topDocuments.map(
        (item): [string, string, number] => [
          "Most requested documents",
          item.name,
          item.count,
        ]
      ),

      ...report.topItems.map(
        (item): [string, string, number] => [
          "Most reserved items",
          item.name,
          item.count,
        ]
      ),
    ];

    const csv =
      "\ufeff" +
      [
        ["Section", "Label", "Value"].map(csvCell).join(","),
        ...rows.map((row) => row.map(csvCell).join(",")),
      ].join("\r\n");

    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" })
    );

    const link = document.createElement("a");
    link.href = url;

    link.download = `campuserve-report-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;

    link.click();

    URL.revokeObjectURL(url);
  };

  /* =====================================================
     RENDER
  ===================================================== */

  return (
    <div className="reports-page">
      <div className="reports-header">
        <div>
          <h1>Reports & Analytics</h1>

          <p>
            Requests, reservations and usage for {range.label}.
            Counted by the date each one was submitted.
          </p>
        </div>

        <div className="reports-actions">
          <select
            value={period}
            aria-label="Report period"
            onChange={(event) =>
              setPeriod(event.target.value as PeriodKey)
            }
          >
            {PERIOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={exportReport}
            disabled={loading}
          >
            Export Report
          </button>
        </div>
      </div>

      {error && (
        <div className="reports-error" role="alert">
          {error}
        </div>
      )}

      {/* SUMMARY CARDS */}

      <div className="reports-summary">
        <div className="report-stat-card">
          <span>Document Requests</span>

          <strong>
            {loading ? "…" : report.requestComparison.current}
          </strong>

          <small>
            {loading
              ? "Loading…"
              : changeText(
                  report.requestComparison,
                  range.prevLabel
                )}
          </small>
        </div>

        <div className="report-stat-card">
          <span>Item Reservations</span>

          <strong>
            {loading ? "…" : report.reservationComparison.current}
          </strong>

          <small>
            {loading
              ? "Loading…"
              : changeText(
                  report.reservationComparison,
                  range.prevLabel
                )}
          </small>
        </div>

        <div className="report-stat-card">
          <span>Completed Transactions</span>

          <strong>
            {loading ? "…" : report.completedComparison.current}
          </strong>

          <small>
            {loading
              ? "Loading…"
              : changeText(
                  report.completedComparison,
                  range.prevLabel
                )}
          </small>
        </div>

        <div className="report-stat-card">
          <span>Active Students</span>
          <strong>{loading ? "…" : activeStudents}</strong>
          <small>Current active accounts</small>
        </div>
      </div>

      {/* ==========================================
          STUDENT POPULATION ANALYTICS
      ========================================== */}

      <section className="student-analytics-section">
        <div className="student-analytics-heading">
          <div>
            <h2>Student Population Analytics</h2>

            <p>
              Visual breakdown of student demographics,
              academic information, and home locations.
            </p>
          </div>

          <span>
            {loading
              ? "Loading student data..."
              : `${studentAnalytics.total} registered students`}
          </span>
        </div>

        {/* SUMMARY */}

        <div className="student-analytics-summary">
          <div>
            <span>Total Students</span>
            <strong>{studentAnalytics.total}</strong>
          </div>

          <div>
            <span>Active Students</span>
            <strong>{studentAnalytics.active}</strong>
          </div>

          <div>
            <span>Inactive Students</span>
            <strong>{studentAnalytics.inactive}</strong>
          </div>

          <div>
            <span>Complete Addresses</span>
            <strong>{studentAnalytics.completeAddress}</strong>
          </div>
        </div>

        {/* ACADEMIC DISTRIBUTION */}

        <h3 className="student-analytics-subheading">
          Academic Distribution
        </h3>

        <div className="student-analytics-charts">
          <StudentDoughnutChart
            title="Students by Year Level"
            items={studentAnalytics.byYear}
          />

          <StudentDistributionChart
            title="Students by College"
            items={studentAnalytics.byCollege}
            color="#527e91"
          />

          <StudentDistributionChart
            title="Students by Program"
            items={studentAnalytics.byProgram}
            color="#668b78"
          />

          <StudentDistributionChart
            title="Students by Campus"
            items={studentAnalytics.byCampus}
            color="#7586aa"
          />

          <StudentDistributionChart
            title="Students by Section"
            items={studentAnalytics.bySection}
            color="#8b7ca8"
          />

          <StudentDoughnutChart
            title="Students by Semester"
            items={studentAnalytics.bySemester}
          />
        </div>

        {/* GEOGRAPHIC DISTRIBUTION */}

        <h3 className="student-analytics-subheading">
          Geographic Distribution
        </h3>

        <div className="student-analytics-charts">
          <StudentDistributionChart
            title="Students by Province"
            items={studentAnalytics.byProvince}
            color="#477b70"
          />

          <StudentDistributionChart
            title="Students by City / Municipality"
            items={studentAnalytics.byMunicipality}
            color="#527e91"
          />

          <StudentDistributionChart
            title="Students by Barangay"
            items={studentAnalytics.byBarangay}
            color="#668b78"
          />
        </div>
      </section>

      {/* ==========================================
          REQUESTS AND RESERVATIONS REPORTS
      ========================================== */}

      <div className="reports-grid">
        {/* REQUESTS OVERVIEW */}

        <div className="report-chart-card large">
          <div className="report-card-header">
            <div>
              <h2>Requests Overview</h2>

              <p>
                Document requests submitted{" "}
                {range.unit === "month" ? "each month" : "each day"}.
              </p>
            </div>
          </div>

          <div className="mock-chart">
            {maxBar === 0 ? (
              <p className="reports-empty">
                {loading
                  ? "Loading…"
                  : "No document requests in this period."}
              </p>
            ) : (
              <>
                <div
                  className={`chart-bars ${
                    range.buckets > 12 ? "dense" : ""
                  }`}
                >
                  {report.series.map((count, index) => (
                    <div
                      key={index}
                      style={{
                        height: `${
                          count === 0
                            ? 0
                            : Math.max(
                                (count / maxBar) * 100,
                                4
                              )
                        }%`,
                      }}
                      title={`${bucketLabel(
                        index,
                        range
                      )}: ${count} request${
                        count === 1 ? "" : "s"
                      }`}
                    />
                  ))}
                </div>

                <div
                  className={`chart-labels ${
                    range.buckets > 12 ? "dense" : ""
                  }`}
                  style={{
                    gridTemplateColumns: `repeat(${range.buckets}, 1fr)`,
                  }}
                >
                  {report.series.map((_, index) => (
                    <span key={index}>
                      {index % labelEvery === 0
                        ? bucketLabel(index, range)
                        : ""}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* REQUEST STATUS */}

        <div className="report-chart-card">
          <div className="report-card-header">
            <h2>Request Status</h2>
          </div>

          <div className="status-report">
            <div>
              <span>Completed</span>

              <strong>
                {percent(report.statusCounts.completed)}
                <small>
                  {" "}
                  ({report.statusCounts.completed})
                </small>
              </strong>
            </div>

            <div>
              <span>In progress</span>

              <strong>
                {percent(report.statusCounts.inProgress)}
                <small>
                  {" "}
                  ({report.statusCounts.inProgress})
                </small>
              </strong>
            </div>

            <div>
              <span>Pending</span>

              <strong>
                {percent(report.statusCounts.pending)}
                <small>
                  {" "}
                  ({report.statusCounts.pending})
                </small>
              </strong>
            </div>

            <div>
              <span>Declined / cancelled</span>

              <strong>
                {percent(report.statusCounts.closed)}
                <small>
                  {" "}
                  ({report.statusCounts.closed})
                </small>
              </strong>
            </div>
          </div>
        </div>

        {/* DOCUMENT AND ITEM TRENDS */}

<div className="report-trends-grid">
  {/* MOST REQUESTED DOCUMENTS */}

  <div className="report-chart-card trend-report-card">
    <TrendLineChart
      title="Most Requested Documents"
      subtitle="Top 5 documents over the selected period"
      series={report.documentTrends}
      labels={Array.from(
        { length: range.buckets },
        (_, index) => bucketLabel(index, range)
      )}
      labelEvery={labelEvery}
    />

    <div className="trend-ranking">
      <h3>Top 5 Requested Documents</h3>

      <div className="ranking-list">
        {report.topDocuments.length === 0 ? (
          <p className="reports-empty">
            No documents requested in this period.
          </p>
        ) : (
          report.topDocuments.map((item, index) => (
            <div key={item.name}>
              <span>{index + 1}</span>
              <p>{item.name}</p>
              <strong>{item.count}</strong>
            </div>
          ))
        )}
      </div>
    </div>
  </div>

  {/* MOST RESERVED ITEMS */}

  <div className="report-chart-card trend-report-card">
    <TrendLineChart
      title="Most Reserved Items"
      subtitle="Top 5 items over the selected period"
      series={report.itemTrends}
      labels={Array.from(
        { length: range.buckets },
        (_, index) => bucketLabel(index, range)
      )}
      labelEvery={labelEvery}
    />

    <div className="trend-ranking">
      <h3>Top 5 Reserved Items</h3>

      <div className="ranking-list">
        {report.topItems.length === 0 ? (
          <p className="reports-empty">
            No items reserved in this period.
          </p>
        ) : (
          report.topItems.map((item, index) => (
            <div key={item.name}>
              <span>{index + 1}</span>
              <p>{item.name}</p>
              <strong>{item.count}</strong>
            </div>
          ))
        )}
      </div>
    </div>
  </div>
</div>

        
      </div>
    </div>
  );
}

export default ReportsAnalytics;