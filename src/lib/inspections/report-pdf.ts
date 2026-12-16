// The PDF report of an inspection, filed in SharePoint with the photos and sent to the client with the result of the
// return (article 7). Handover: annex A of the contract filled in (unit, plate, setpoint, products, equipment, damage
// at departure), the checklist, the readings, the photos and the signature. Return: the same, with the checklist
// compared to the handover, the list of new damages and each photo next to the handover's.
// Drawn with pdf-lib in the contract's fonts and colours (src/lib/providers/signature).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { fmt, quebecDay } from "@/lib/dates";
import { loadContractFonts, type ContractFonts } from "@/lib/providers/signature/contract-fonts";
import { quebecTimeOfDay } from "@/lib/providers/signature/contract-pdf";
import {
  INSPECTION_KIND_LABEL,
  POINT_CHANGE_LABEL,
  POINT_STATE_LABEL,
  PRODUCT_KIND_LABEL,
  compareChecklists,
  degreesText,
  pointsFor,
  type Checklist,
  type InspectionKind,
  type PhotoAngle,
  type Readings,
} from "./checklist";

const PAGE: [number, number] = [612, 792];
const LEFT = 54;
const RIGHT = 558;
const WIDTH = RIGHT - LEFT;
const PHOTO_GAP = 10;
const PHOTO_CELL_WIDTH = (WIDTH - PHOTO_GAP) / 2;
const PHOTO_BOX_HEIGHT = PHOTO_CELL_WIDTH * 0.75;
const TOP = 698;
const BOTTOM = 54;
const BODY = 8.5;
const LEAD = 11.5;
const PAD = 3.5;

const CYAN = rgb(0, 0.619608, 0.870588);
const NAVY = rgb(0, 0.372549, 0.607843);
const MUTED = rgb(0.321569, 0.388235, 0.439216);
const INK = rgb(0.145098, 0.203922, 0.25098);
const HEADER_RULE = rgb(0.407843, 0.737255, 0.913725);
const TINT = rgb(0.611765, 0.811765, 0.941176);
const PANEL = rgb(0.894, 0.933, 0.957);
const WHITE = rgb(1, 1, 1);
const RED = rgb(0.75, 0.1, 0.1);

const LOGO_PATH = path.join(process.cwd(), "public/brand/logo-stacked.png");

export type ReportPhoto = { caption: string; bytes: Uint8Array | null };

export type ReportInput = {
  kind: InspectionKind;
  trailer: { name: string; size: string; plate: string | null };
  client: { label: string; email: string | null; phone: string | null };
  reservation: { ref: string; pickupDay: string | null; returnDay: string | null; transport: string };
  inspector: string;
  completedAt: Date;
  checklist: Checklist;
  readings: Readings;
  notes: string | null;
  // The return compares itself with the handover (null when the rental started without one).
  handover: { checklist: Checklist; readings: Readings; completedAt: Date | null } | null;
  signature: { signerName: string; signedAt: Date; image: Uint8Array | null; reserves: string | null } | null;
  clientAbsentReason: string | null;
  angles: { angle: PhotoAngle; photo: ReportPhoto | null; handoverPhoto: ReportPhoto | null }[];
  issuePhotos: ReportPhoto[];
  insurancePhoto: ReportPhoto | null;
  extraPhotos: ReportPhoto[];
};

export function whenInQuebec(date: Date): string {
  return `${fmt(quebecDay(date))} à ${quebecTimeOfDay(date)}`;
}

const degrees = degreesText;

type Cell = { text: string; bold?: boolean; color?: RGB };

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

class Writer {
  readonly pages: PDFPage[] = [];
  private page!: PDFPage;
  private y = TOP;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: ContractFonts,
    private readonly logo: PDFImage,
    private readonly headerTitle: string,
  ) {
    this.newPage();
  }

  private newPage() {
    const page = this.doc.addPage(PAGE);
    page.drawRectangle({ x: 0, y: 786, width: PAGE[0], height: 6, color: CYAN });
    const logoHeight = 62;
    page.drawImage(this.logo, { x: 54.54, y: 720, width: (this.logo.width / this.logo.height) * logoHeight, height: logoHeight });
    const title = this.display(this.headerTitle);
    page.drawText(title, { x: RIGHT - this.fonts.display.widthOfTextAtSize(title, 10), y: 758, size: 10, font: this.fonts.display, color: NAVY });
    const subtitle = this.fonts.clean("Remorques Réfrigérées ICEBOX Inc.");
    page.drawText(subtitle, { x: RIGHT - this.fonts.body.widthOfTextAtSize(subtitle, 8), y: 742, size: 8, font: this.fonts.body, color: MUTED });
    page.drawLine({ start: { x: LEFT, y: 714 }, end: { x: RIGHT, y: 714 }, thickness: 1, color: HEADER_RULE });
    page.drawLine({ start: { x: LEFT, y: 42 }, end: { x: RIGHT, y: 42 }, thickness: 1, color: TINT });
    this.pages.push(page);
    this.page = page;
    this.y = TOP;
  }

  private display(text: string) {
    return this.fonts.custom ? this.fonts.clean(text) : this.fonts.clean(text).toUpperCase();
  }

  // Room for `height` points on this page, or a new page.
  ensure(height: number) {
    if (this.y - height < BOTTOM) this.newPage();
  }

  space(points: number) {
    this.y -= points;
  }

  wrap(text: string, width: number, font: PDFFont, size = BODY): string[] {
    const out: string[] = [];
    // `clean` turns a line break into a space: the text is split into its lines first.
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of this.fonts.clean(paragraph).split(" ")) {
        if (!word) continue;
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) > width && line) {
          out.push(line);
          line = word;
        } else line = candidate;
        // A word wider than the column (a long address) is cut.
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      out.push(line);
    }
    return out.length ? out : [""];
  }

  // `keepWith`: the height of what must stay on the heading's page with it (the first row of photos), so that a
  // heading is never left alone at the bottom of a page.
  heading(text: string, keepWith = 0) {
    this.ensure(40 + keepWith);
    this.space(10);
    const shown = this.display(text);
    this.page.drawText(shown, { x: LEFT, y: this.y - 11, size: 10.1, font: this.fonts.display, color: NAVY });
    this.space(19);
  }

  title(text: string, sub: string) {
    const shown = this.display(text);
    this.page.drawText(shown, { x: LEFT, y: this.y - 18, size: 16, font: this.fonts.display, color: NAVY });
    this.space(26);
    for (const line of this.wrap(sub, WIDTH, this.fonts.body, 9)) {
      this.page.drawText(line, { x: LEFT, y: this.y - 9, size: 9, font: this.fonts.body, color: MUTED });
      this.space(12);
    }
    this.space(4);
  }

  paragraph(text: string, options: { color?: RGB; bold?: boolean } = {}) {
    const font = options.bold ? this.fonts.bold : this.fonts.body;
    for (const line of this.wrap(text, WIDTH, font)) {
      this.ensure(LEAD);
      this.page.drawText(line, { x: LEFT, y: this.y - 9, size: BODY, font, color: options.color ?? INK });
      this.space(LEAD);
    }
  }

  // A shaded table, as in the contract. `widths` add up to the page width; the header row repeats on a new page.
  table(widths: number[], header: Cell[] | null, rows: Cell[][]) {
    const lay = (cells: Cell[]) => {
      const lines = cells.map((cell, i) => this.wrap(cell.text, widths[i] - 2 * 6, cell.bold ? this.fonts.bold : this.fonts.body));
      return { cells, lines, height: Math.max(...lines.map((l) => l.length)) * LEAD + PAD * 2 };
    };
    const head = header ? lay(header) : null;
    const draw = (row: ReturnType<typeof lay>, fill: RGB, textColor?: RGB) => {
      this.page.drawRectangle({ x: LEFT, y: this.y - row.height, width: WIDTH, height: row.height, color: fill });
      let x = LEFT;
      row.cells.forEach((cell, i) => {
        const font = cell.bold ? this.fonts.bold : this.fonts.body;
        row.lines[i].forEach((line, n) => {
          this.page.drawText(line, { x: x + 6, y: this.y - PAD - 9 - n * LEAD, size: BODY, font, color: textColor ?? cell.color ?? INK });
        });
        x += widths[i];
      });
      this.page.drawLine({ start: { x: LEFT, y: this.y - row.height }, end: { x: RIGHT, y: this.y - row.height }, thickness: 0.5, color: WHITE });
      this.space(row.height);
    };
    let first = true;
    for (const cells of rows) {
      const row = lay(cells);
      const needs = row.height + (first && head ? head.height : 0);
      if (this.y - needs < BOTTOM) {
        this.newPage();
        first = true;
      }
      if (first && head) draw(head, TINT, NAVY);
      first = false;
      draw(row, PANEL);
    }
    this.space(6);
  }

  private async embed(bytes: Uint8Array | null): Promise<PDFImage | null> {
    if (!bytes) return null;
    try {
      if (isJpeg(bytes)) return await this.doc.embedJpg(bytes);
      if (isPng(bytes)) return await this.doc.embedPng(bytes);
    } catch (error) {
      console.error("Inspection report: a photo could not be embedded", error);
    }
    return null;
  }

  // A photo fitted in its box, or a box saying it is missing.
  private drawPhoto(image: PDFImage | null, x: number, top: number, width: number, height: number) {
    if (!image) {
      this.page.drawRectangle({ x, y: top - height, width, height, color: PANEL });
      const text = this.fonts.clean("Photo non disponible");
      this.page.drawText(text, {
        x: x + (width - this.fonts.body.widthOfTextAtSize(text, BODY)) / 2,
        y: top - height / 2,
        size: BODY,
        font: this.fonts.body,
        color: MUTED,
      });
      return;
    }
    const scale = Math.min(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    this.page.drawImage(image, { x: x + (width - w) / 2, y: top - height + (height - h) / 2, width: w, height: h });
  }

  // The height of one row of photos (with its title for the comparison), captions included.
  photoRowHeight(titled = false): number {
    return (titled ? 14 : 0) + PHOTO_BOX_HEIGHT + 22;
  }

  // Photos two by two, each with its caption under it; a row's `title` (the comparison) goes above it.
  async photoRows(rows: { title?: string; photos: (ReportPhoto | null)[] }[]) {
    const cellWidth = PHOTO_CELL_WIDTH;
    const boxHeight = PHOTO_BOX_HEIGHT;
    for (const row of rows) {
      const titleHeight = row.title ? 14 : 0;
      this.ensure(this.photoRowHeight(Boolean(row.title)));
      if (row.title) {
        this.page.drawText(this.fonts.clean(row.title), { x: LEFT, y: this.y - 10, size: 9, font: this.fonts.bold, color: NAVY });
        this.space(titleHeight);
      }
      const top = this.y;
      for (let i = 0; i < row.photos.length; i++) {
        const photo = row.photos[i];
        const x = LEFT + i * (cellWidth + PHOTO_GAP);
        this.drawPhoto(await this.embed(photo?.bytes ?? null), x, top, cellWidth, boxHeight);
        const caption = this.wrap(photo?.caption ?? "", cellWidth, this.fonts.body, 7.5)[0];
        this.page.drawText(caption, { x, y: top - boxHeight - 10, size: 7.5, font: this.fonts.body, color: MUTED });
      }
      this.space(boxHeight + 20);
    }
  }

  async signature(image: Uint8Array | null, lines: string[]) {
    const embedded = await this.embed(image);
    const height = embedded ? 60 : 0;
    this.ensure(height + lines.length * LEAD + 8);
    if (embedded) {
      const scale = Math.min(220 / embedded.width, 56 / embedded.height);
      this.page.drawImage(embedded, { x: LEFT, y: this.y - 58, width: embedded.width * scale, height: embedded.height * scale });
      this.page.drawLine({ start: { x: LEFT, y: this.y - 60 }, end: { x: LEFT + 230, y: this.y - 60 }, thickness: 0.6, color: MUTED });
      this.space(height + 4);
    }
    for (const line of lines) this.paragraph(line);
  }

  footer(text: string) {
    this.pages.forEach((page, index) => {
      const left = this.fonts.clean(text);
      page.drawText(left, { x: LEFT, y: 28, size: 7, font: this.fonts.body, color: MUTED });
      const count = `${index + 1} / ${this.pages.length}`;
      page.drawText(count, { x: RIGHT - this.fonts.body.widthOfTextAtSize(count, 7), y: 28, size: 7, font: this.fonts.body, color: MUTED });
    });
  }
}

const stateText = (entry: { state: keyof typeof POINT_STATE_LABEL } | null | undefined) => (entry ? POINT_STATE_LABEL[entry.state] : "—");

export async function renderInspectionReport(input: ReportInput, options: { fontDir?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const label = INSPECTION_KIND_LABEL[input.kind];
  const reportTitle = input.kind === "handover" ? "Rapport de remise" : "Rapport de retour";
  doc.setTitle(`${reportTitle} – ${input.trailer.name} – ${input.client.label}`);
  doc.setLanguage("fr-CA");
  doc.setCreator("ICEBOX – console");
  const fonts = await loadContractFonts(doc, options.fontDir);
  const logo = await doc.embedPng(await readFile(LOGO_PATH));
  const w = new Writer(doc, fonts, logo, reportTitle.toUpperCase());

  w.title(
    `${reportTitle} — ${input.trailer.name}`,
    `Inspection faite par ${input.inspector} le ${whenInQuebec(input.completedAt)}.`,
  );

  w.heading("Location");
  w.table(
    [150, WIDTH - 150],
    null,
    [
      [{ text: "Locataire", bold: true }, { text: [input.client.label, input.client.email, input.client.phone].filter(Boolean).join(" • ") }],
      [{ text: "Réservation", bold: true }, { text: `Réf. ${input.reservation.ref}` }],
      [
        { text: "Période", bold: true },
        { text: input.reservation.pickupDay && input.reservation.returnDay ? `Du ${fmt(input.reservation.pickupDay)} au ${fmt(input.reservation.returnDay)}` : "—" },
      ],
      [{ text: "Transport", bold: true }, { text: input.reservation.transport }],
    ],
  );

  const comparison = input.kind === "return" ? compareChecklists(input.handover?.checklist ?? null, input.checklist, input.trailer.size) : null;
  const points = pointsFor(input.trailer.size);
  const r = input.readings;

  if (input.kind === "handover") {
    const damages = points.filter((p) => input.checklist[p.id]?.state === "issue");
    const equipment = points.filter((p) => p.id === "equipements" || p.id === "marche");
    w.heading("Fiche de remise (annexe A du contrat)");
    w.table(
      [150, WIDTH - 150],
      null,
      [
        [{ text: "Unité", bold: true }, { text: `${input.trailer.name} • ICEBOX ${input.trailer.size}` }],
        [{ text: "Immatriculation", bold: true }, { text: input.trailer.plate || "—" }],
        [{ text: "Consigne", bold: true }, { text: degrees(r.setpointC) }],
        [{ text: "Température affichée", bold: true }, { text: degrees(r.temperatureC) }],
        [
          { text: "Produits", bold: true },
          { text: [r.productsKind ? PRODUCT_KIND_LABEL[r.productsKind] : null, r.products?.trim() || null].filter(Boolean).join(" • ") || "—" },
        ],
        [{ text: "Consignes remises", bold: true }, { text: r.instructionsGiven === true ? "Oui" : r.instructionsGiven === false ? "Non" : "—" }],
        [
          { text: "Équipements", bold: true },
          { text: equipment.map((p) => `${p.label} : ${stateText(input.checklist[p.id])}`).join(" • ") },
        ],
        [{ text: "Accessoires remis", bold: true }, { text: r.accessories?.trim() || "—" }],
        [
          { text: "Dommages au départ", bold: true },
          { text: damages.length ? damages.map((p) => `${p.label} : ${input.checklist[p.id]?.note ?? ""}`).join("\n") : "Aucun" },
        ],
      ],
    );
  } else {
    const fresh = comparison!.filter((c) => c.change === "new_damage");
    w.heading("Résultat du retour");
    w.table(
      [150, WIDTH - 150],
      null,
      [
        [{ text: "Unité", bold: true }, { text: `${input.trailer.name} • ICEBOX ${input.trailer.size}` }],
        [
          { text: "Température affichée", bold: true },
          { text: `${degrees(r.temperatureC)}${input.handover ? ` (remise : ${degrees(input.handover.readings.temperatureC)})` : ""}` },
        ],
        [
          { text: "Nouveaux dommages", bold: true, color: fresh.length ? RED : undefined },
          {
            text: fresh.length ? fresh.map((c) => `${c.point.label} : ${c.return?.note ?? ""}`).join("\n") : "Aucun",
            color: fresh.length ? RED : undefined,
          },
        ],
        [{ text: "Remise comparée", bold: true }, { text: input.handover?.completedAt ? `Remise du ${whenInQuebec(input.handover.completedAt)}` : "Aucune inspection de remise dans la console : à comparer à la main" }],
      ],
    );
  }

  w.heading("Grille de vérification");
  if (comparison) {
    w.table(
      [24, 130, 62, 62, WIDTH - 278],
      [{ text: "N°" }, { text: "Point" }, { text: "Remise" }, { text: "Retour" }, { text: "Note et changement" }],
      comparison.map((c) => {
        const flagged = c.change === "new_damage";
        const change = POINT_CHANGE_LABEL[c.change];
        return [
          { text: String(c.point.number) },
          { text: c.point.label, bold: true },
          { text: stateText(c.handover) },
          { text: stateText(c.return), bold: flagged, color: flagged ? RED : undefined },
          { text: [change, c.return?.note].filter(Boolean).join(" — "), color: flagged ? RED : undefined },
        ];
      }),
    );
  } else {
    w.table(
      [24, 150, 70, WIDTH - 244],
      [{ text: "N°" }, { text: "Point" }, { text: "État" }, { text: "Note" }],
      points.map((p) => {
        const entry = input.checklist[p.id];
        return [{ text: String(p.number) }, { text: p.label, bold: true }, { text: stateText(entry), bold: entry?.state === "issue" }, { text: entry?.note ?? "" }];
      }),
    );
  }

  if (input.notes?.trim()) {
    w.heading("Notes");
    w.paragraph(input.notes.trim());
  }

  w.heading(input.kind === "handover" ? "Signature du locataire à la remise" : "Signature du locataire au retour");
  if (input.signature) {
    await w.signature(input.signature.image, [
      `${input.signature.signerName} — le ${whenInQuebec(input.signature.signedAt)}`,
      `Réserves du locataire : ${input.signature.reserves?.trim() || "aucune"}`,
    ]);
  } else if (input.clientAbsentReason?.trim()) {
    w.paragraph(`Locataire absent : ${input.clientAbsentReason.trim()}`);
  } else {
    w.paragraph(input.kind === "return" ? "Non signé (la signature est facultative au retour)." : "Non signé.", { color: MUTED });
  }

  if (input.kind === "return") {
    w.heading("Photos : remise | retour", w.photoRowHeight(true));
    await w.photoRows(
      input.angles.map((a) => ({
        title: `${a.angle.number}. ${a.angle.label}`,
        photos: [
          a.handoverPhoto ? { ...a.handoverPhoto, caption: "Remise" } : { caption: "Remise : pas de photo", bytes: null },
          a.photo ? { ...a.photo, caption: "Retour" } : null,
        ],
      })),
    );
  } else {
    w.heading("Photos imposées", w.photoRowHeight());
    const photos = input.angles.map((a) => a.photo ?? { caption: `${a.angle.number}. ${a.angle.label}`, bytes: null });
    const rows: { photos: ReportPhoto[] }[] = [];
    for (let i = 0; i < photos.length; i += 2) rows.push({ photos: photos.slice(i, i + 2) });
    await w.photoRows(rows);
  }

  const others: [string, ReportPhoto[]][] = [
    ["Photos des problèmes", input.issuePhotos],
    ["Preuve d'assurance du locataire", input.insurancePhoto ? [input.insurancePhoto] : []],
    ["Autres photos", input.extraPhotos],
  ];
  for (const [title, photos] of others) {
    if (!photos.length) continue;
    w.heading(title, w.photoRowHeight());
    const rows: { photos: ReportPhoto[] }[] = [];
    for (let i = 0; i < photos.length; i += 2) rows.push({ photos: photos.slice(i, i + 2) });
    await w.photoRows(rows);
  }

  w.footer(`${label} • ${input.trailer.name} • Réf. ${input.reservation.ref} • ${input.client.label}`);
  return doc.save();
}
