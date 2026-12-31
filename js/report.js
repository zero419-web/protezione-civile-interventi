/**
 * 📄 Generazione del verbale PDF e del pacchetto ZIP, senza librerie esterne.
 * Licenza: EUPL v1.2.
 */

// Larghezze AFM di Helvetica per i caratteri ASCII 32..126 (millesimi di em)
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const WIN_EXTRA = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };

const winBytes = (text) => Array.from(String(text), (ch) => {
    if (WIN_EXTRA[ch]) return WIN_EXTRA[ch];
    const c = ch.codePointAt(0);
    return (c >= 32 && c <= 126) || (c >= 160 && c <= 255) ? c : 63;
});
const pdfString = (text) => winBytes(text).map((c) => {
    if (c === 40 || c === 41 || c === 92) return '\\' + String.fromCharCode(c);
    return c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c);
}).join('');
const textWidth = (text, size, bold) => winBytes(text)
    .reduce((sum, c) => sum + (c >= 32 && c <= 126 ? W[c - 32] : 556), 0) * size / 1000 * (bold ? 1.06 : 1);

function wrap(text, size, maxWidth, bold) {
    const lines = [];
    for (const paragraph of String(text).split(/\r?\n/)) {
        let line = '';
        for (let word of paragraph.split(/\s+/).filter(Boolean)) {
            while (textWidth(word, size, bold) > maxWidth) {
                let cut = word.length - 1;
                while (cut > 1 && textWidth(word.slice(0, cut), size, bold) > maxWidth) cut--;
                if (line) { lines.push(line); line = ''; }
                lines.push(word.slice(0, cut));
                word = word.slice(cut);
            }
            const probe = line ? line + ' ' + word : word;
            if (textWidth(probe, size, bold) > maxWidth) { lines.push(line); line = word; }
            else line = probe;
        }
        lines.push(line);
    }
    return lines;
}

export class PdfDocument {
    constructor(header = '', footer = '') {
        this.header = header;
        this.footer = footer;
        this.pages = [];
        this.images = [];
        this.margin = 50;
        this.width = 595;
        this.height = 842;
        this.newPage();
    }
    newPage() {
        this.page = { ops: [] };
        this.pages.push(this.page);
        this.y = this.height - this.margin - 14;
    }
    need(h) { if (this.y - h < this.margin + 20) this.newPage(); }
    get inner() { return this.width - 2 * this.margin; }
    write(text, x, y, size, bold, color = '0 0 0') {
        this.page.ops.push(`BT ${color} rg /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfString(text)}) Tj ET`);
    }
    title(text, size = 15) {
        for (const line of wrap(text, size, this.inner, true)) {
            this.need(size + 8);
            this.write(line, this.margin, this.y - size, size, true, '0.04 0.23 0.44');
            this.y -= size + 6;
        }
    }
    section(text) {
        this.need(48);
        this.y -= 10;
        this.page.ops.push(`0.91 0.94 0.98 rg ${this.margin} ${this.y - 17} ${this.inner} 18 re f`);
        this.write(text.toUpperCase(), this.margin + 6, this.y - 12, 9.5, true, '0.04 0.23 0.44');
        this.y -= 26;
    }
    paragraph(text, size = 10, bold = false) {
        for (const line of wrap(text, size, this.inner, bold)) {
            this.need(size + 4);
            this.write(line, this.margin, this.y - size, size, bold);
            this.y -= size + 4;
        }
    }
    field(label, value) {
        if (value === undefined || value === null || value === '') return;
        const labelW = 150;
        const lines = wrap(value, 10, this.inner - labelW);
        const labels = wrap(label, 9, labelW - 10, true);
        const rows = Math.max(lines.length, labels.length);
        for (let i = 0; i < rows; i++) {
            this.need(14);
            if (labels[i]) this.write(labels[i], this.margin, this.y - 10, 9, true, '0.3 0.35 0.42');
            if (lines[i] !== undefined) this.write(lines[i], this.margin + labelW, this.y - 10, 10, false);
            this.y -= 13.5;
        }
        this.y -= 2;
    }
    /** `jpeg` = { bytes: Uint8Array, w, h } */
    image(jpeg, maxW, maxH, caption = '') {
        const scale = Math.min(maxW / jpeg.w, maxH / jpeg.h);
        const w = jpeg.w * scale, h = jpeg.h * scale;
        const capLines = caption ? wrap(caption, 8.5, this.inner) : [];
        this.need(h + capLines.length * 12 + 14);
        const name = 'I' + this.images.push(jpeg);
        this.page.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${this.margin} ${(this.y - h).toFixed(2)} cm /${name} Do Q`);
        this.y -= h + 4;
        for (const line of capLines) {
            this.write(line, this.margin, this.y - 9, 8.5, false, '0.3 0.35 0.42');
            this.y -= 12;
        }
        this.y -= 10;
    }
    build() {
        const enc = new TextEncoder();
        const objects = [];
        const add = (parts) => objects.push(parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p)));
        const imageStart = 5;
        const pageStart = imageStart + this.images.length;
        add(['<< /Type /Catalog /Pages 2 0 R >>']);
        add([`<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageStart + i * 2} 0 R`).join(' ')}] >>`]);
        add(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
        add(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
        for (const img of this.images) {
            add([`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`, img.bytes, '\nendstream']);
        }
        const xobjects = this.images.map((_, i) => `/I${i + 1} ${imageStart + i} 0 R`).join(' ');
        this.pages.forEach((page, i) => {
            const saved = this.page;
            this.page = page;
            this.write(this.header, this.margin, this.height - 32, 8, false, '0.4 0.4 0.45');
            this.write(this.footer, this.margin, 28, 7.5, false, '0.4 0.4 0.45');
            this.write(`Pagina ${i + 1} di ${this.pages.length}`, this.width - this.margin - 62, 28, 7.5, false, '0.4 0.4 0.45');
            this.page = saved;
            const stream = enc.encode(page.ops.join('\n'));
            add([`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xobjects} >> >> /Contents ${pageStart + i * 2 + 1} 0 R >>`]);
            add([`<< /Length ${stream.length} >>\nstream\n`, stream, '\nendstream']);
        });
        const chunks = [enc.encode('%PDF-1.4\n')];
        let offset = chunks[0].length;
        const offsets = [];
        const push = (b) => { chunks.push(b); offset += b.length; };
        objects.forEach((parts, i) => {
            offsets.push(offset);
            push(enc.encode(`${i + 1} 0 obj\n`));
            parts.forEach(push);
            push(enc.encode('\nendobj\n'));
        });
        const xref = offset;
        push(enc.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
            offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
            `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));
        return concat(chunks);
    }
}

function concat(chunks) {
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
});
const crc32 = (b) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};

/** ZIP senza compressione (foto e PDF sono già compressi). `entries` = [{ name, bytes }] */
export function buildZip(entries) {
    const enc = new TextEncoder();
    const local = [], central = [];
    let offset = 0;
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const { name, bytes } of entries) {
        const nameBytes = enc.encode(name);
        const crc = crc32(bytes);
        const head = (size, sig, isCentral) => {
            const v = new DataView(new ArrayBuffer(size));
            v.setUint32(0, sig, true);
            let p = 4;
            if (isCentral) { v.setUint16(p, 20, true); p += 2; }
            v.setUint16(p, 20, true); v.setUint16(p + 2, 0x0800, true); v.setUint16(p + 4, 0, true);
            v.setUint16(p + 6, time, true); v.setUint16(p + 8, date, true);
            v.setUint32(p + 10, crc, true); v.setUint32(p + 14, bytes.length, true); v.setUint32(p + 18, bytes.length, true);
            v.setUint16(p + 22, nameBytes.length, true);
            if (isCentral) v.setUint32(42, offset, true);
            return new Uint8Array(v.buffer);
        };
        local.push(head(30, 0x04034b50, false), nameBytes, bytes);
        central.push(head(46, 0x02014b50, true), nameBytes);
        offset += 30 + nameBytes.length + bytes.length;
    }
    const dir = concat(central);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, dir.length, true);
    end.setUint32(16, offset, true);
    return concat([...local, dir, new Uint8Array(end.buffer)]);
}
