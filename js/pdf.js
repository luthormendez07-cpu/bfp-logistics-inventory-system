/* Makes a PDF of a paper (assets/papers.css) and downloads it, without the print window. The browser lays the
   paper out at the width of an A4 page, then every line of text, rule and picture is put on the PDF at the
   same place. So the PDF follows assets/papers.css by itself. The text stays text: it can be searched and copied. */
const pdfs = (() => {
  // In mm: an A4 page, and the empty space around a report. A slip fills its page to the edges.
  const PAGE = { width: 210, height: 297 },
    MARGINS = { top: 13, side: 12, bottom: 15 },
    NONE = { top: 0, side: 0, bottom: 0 };
  const NOT_MADE = 'The PDF was not made. Check your internet, then press Export again.';
  const mm = px => (px * 25.4) / 96;

  /* jsPDF and the fonts are large, so they load only for the first export. */
  const loaded = new Map();
  function need(src) {
    if (!loaded.has(src))
      loaded.set(
        src,
        new Promise((done, failed) => {
          const script = make('script', { src });
          script.onload = done;
          script.onerror = () => {
            loaded.delete(src); // So the next try loads it again.
            script.remove();
            failed(new Error('not loaded: ' + src));
          };
          document.head.append(script);
        })
      );
    return loaded.get(src);
  }

  const pencil = document.createElement('canvas').getContext('2d');
  const fontOf = style => `${style.fontFamily.split(',')[0].replace(/["']/g, '')} ${style.fontWeight}`;
  const draws = style => (width, line) => parseFloat(style[width]) > 0 && style[line] !== 'none';

  /* The pieces of the paper that are never cut in two. until: what must fit on the same page with it. */
  function piecesOf(paper) {
    const pieces = [];
    const add = (element, until = element, head = null) => pieces.push({ element, until, head });
    for (const part of paper.children) {
      if (part.matches('.signs')) add(part, part.nextElementSibling ?? part);
      else if (!part.matches('section:not(.copy)')) add(part);
      else {
        const head = part.querySelector('thead'),
          title = part.querySelector('h2');
        const first = part.querySelector('tbody tr') ?? part.lastElementChild;
        if (title) add(title, first); // A title is never alone at the end of a page.
        if (!head) add(part.lastElementChild);
        else {
          add(head, first);
          for (const row of part.querySelectorAll('tbody tr')) add(row, row, head);
        }
      }
    }
    return pieces;
  }

  /* A text in lines, each with its place. A text on one line needs no search for where it breaks. */
  function linesOf(node) {
    const range = document.createRange(),
      text = node.data;
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    if (!rects.length || !text.trim()) return [];
    if (rects.length === 1) return [{ text, box: rects[0] }];
    const lines = [];
    let at = 0;
    for (const letter of text) {
      range.setStart(node, at);
      range.setEnd(node, (at += letter.length));
      const box = range.getBoundingClientRect(),
        line = lines.at(-1);
      if (!box.width) continue; // The space where the line breaks.
      if (line && Math.abs(line.box.top - box.top) < 2) {
        line.text += letter;
        line.box = new DOMRect(line.box.left, line.box.top, box.right - line.box.left, line.box.height);
      } else lines.push({ text: letter, box });
    }
    return lines;
  }

  /* place gives where something of the paper is on the page, in mm. */
  function drawText(doc, node, place) {
    const style = getComputedStyle(node.parentElement),
      font = fontOf(style),
      size = parseFloat(style.fontSize);
    pencil.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pencil.measureText('x');
    for (const { text, box } of linesOf(node)) {
      const words = text.replace(/\s+/g, ' ').trimEnd();
      const [x, y] = place(box.left, box.top + (box.height * up) / (up + down));
      doc.setFont(font);
      const known = doc.getFont().metadata.cmap.unicode.codeMap;
      if ([...words].some(letter => !known[letter.codePointAt(0)])) {
        drawLetters(doc, words, pencil.font, style.color, box, place);
        continue;
      }
      doc.setFontSize(size * 0.75);
      doc.setTextColor(...rgb(style.color));
      // The browser's letters stand a little closer or wider, so the line gets the same width.
      const wide = mm(pencil.measureText(words).width);
      doc.text(words, x, y, { charSpace: words.length > 1 ? (wide - doc.getTextWidth(words)) / words.length : 0 });
    }
  }
  /* Letters that the website's fonts don't have, such as Chinese ones, go in as a small picture of the line. */
  function drawLetters(doc, words, font, color, box, place) {
    const canvas = make('canvas', { width: Math.ceil(box.width * 4) + 8, height: Math.ceil(box.height * 4) });
    const draw = canvas.getContext('2d');
    draw.scale(4, 4);
    draw.font = font;
    draw.fillStyle = color;
    draw.textBaseline = 'middle';
    draw.fillText(words, 0, box.height / 2);
    doc.addImage(canvas, 'PNG', ...place(box.left, box.top), mm(canvas.width / 4), mm(canvas.height / 4));
  }
  const rgb = color =>
    color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number);

  function drawRules(doc, element, place) {
    const style = getComputedStyle(element),
      has = draws(style),
      box = element.getBoundingClientRect();
    for (const side of ['Top', 'Bottom', 'Left', 'Right']) {
      if (!has(`border${side}Width`, `border${side}Style`)) continue;
      const wide = parseFloat(style[`border${side}Width`]);
      const across = side === 'Top' || side === 'Bottom',
        half = wide / 2;
      const [x, y] = place(
        side === 'Right' ? box.right - half : side === 'Left' ? box.left + half : box.left,
        side === 'Top' ? box.top + half : side === 'Bottom' ? box.bottom - half : box.top
      );
      doc.setDrawColor(...rgb(style[`border${side}Color`]));
      doc.setLineWidth(mm(wide));
      doc.setLineDashPattern(style[`border${side}Style`] === 'dashed' ? [1.2, 1.2] : [], 0);
      doc.line(x, y, across ? x + mm(box.width) : x, across ? y : y + mm(box.height));
    }
  }

  /* The same stripes as .paper-head in assets/papers.css: how far each starts and ends from the right, in mm. */
  function drawStripes(doc, element, place) {
    const box = element.getBoundingClientRect(),
      [left, top] = place(box.left, box.top),
      wide = mm(box.width),
      tall = mm(box.height),
      across = Math.sin((112 * Math.PI) / 180),
      down = -Math.cos((112 * Math.PI) / 180);
    const at = (far, y) => left + wide - (far + (y - tall) * down) / across;
    const ember = getComputedStyle(element).getPropertyValue('--ember').trim();
    for (const [from, to, color] of [
      [34, 31, '#ffcda3'],
      [28.5, 21.5, '#ff9a56'],
      [19, 6, ember]
    ]) {
      const [a, b, c, d] = [at(from, 0), at(to, 0), at(to, tall), at(from, tall)];
      doc.setFillColor(color);
      doc.lines(
        [
          [b - a, 0],
          [c - b, tall],
          [d - c, 0]
        ],
        a,
        top,
        [1, 1],
        'F',
        true
      );
    }
  }
  function drawPicture(doc, img, place) {
    const box = img.getBoundingClientRect();
    const canvas = make('canvas', { width: Math.round(box.width * 5), height: Math.round(box.height * 5) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    doc.addImage(canvas, 'PNG', ...place(box.left, box.top), mm(box.width), mm(box.height), img.src, 'FAST');
  }

  function draw(doc, element, place) {
    for (const one of [element, ...element.querySelectorAll('*')]) {
      if (one.matches('.paper-head')) drawStripes(doc, one, place);
      if (one.matches('img')) drawPicture(doc, one, place);
      else drawRules(doc, one, place);
    }
    const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) drawText(doc, words.currentNode, place);
  }

  function file(paper, title) {
    const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    doc.setProperties({ title });
    for (const [name, font] of Object.entries(PDF_FONTS)) {
      doc.addFileToVFS(name + '.ttf', font);
      doc.addFont(name + '.ttf', name, 'normal');
    }
    const { left } = paper.getBoundingClientRect(),
      isSlip = paper.matches('.slip-paper'),
      space = isSlip ? NONE : MARGINS,
      room = PAGE.height - space.top - space.bottom + 0.5; // Half a mm for rounding.
    const yOf = (element, side) => element.getBoundingClientRect()[side];
    let start = yOf(paper, 'top'); // What is at the top of this page.
    const place = (x, y) => [space.side + mm(x - left), space.top + mm(y - start)];
    for (const { element, until, head } of piecesOf(paper)) {
      const top = yOf(element, 'top');
      if (mm(yOf(until, 'bottom') - start) > room && top > start) {
        doc.addPage();
        start = top;
        if (head) {
          // A long table has its headings on every page.
          start = yOf(head, 'top');
          draw(doc, head, place);
          start = top - head.getBoundingClientRect().height;
        }
      }
      draw(doc, element, place);
    }
    if (isSlip) return doc.output('blob');
    const pages = doc.getNumberOfPages();
    doc
      .setFont('Urbanist 500')
      .setFontSize(8.5)
      .setTextColor(...rgb(getComputedStyle(paper).color));
    for (let page = 1; page <= pages; page++)
      doc.setPage(page).text(`Page ${page} of ${pages}`, PAGE.width - space.side, PAGE.height - 8, { align: 'right' });
    return doc.output('blob');
  }

  /* Downloads the paper as a PDF with this name. */
  async function download(paper, name) {
    const place = make('div', { className: 'measured', inert: true }, paper);
    place.setAttribute('aria-hidden', 'true');
    document.body.append(place);
    try {
      await Promise.all([
        need('js/vendor/jspdf.js'),
        need('js/vendor/pdf-fonts.js'),
        document.fonts.ready,
        ...[...place.querySelectorAll('img')].map(img => img.decode())
      ]);
      const link = make('a', { href: URL.createObjectURL(file(paper, name)), download: name + '.pdf' });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } finally {
      place.remove();
    }
  }

  /* Downloads what work gives, [paper, name], and says so in the line with this id. Gives whether it worked. */
  let busy = false;
  async function save(line, work) {
    if (busy) return false;
    busy = true;
    say(line, '');
    try {
      const [paper, name] = await work();
      await download(paper, name);
      say(line, `${name}.pdf is in your Downloads folder.`);
      return true;
    } catch (error) {
      console.error(error);
      say(line, NOT_MADE, true);
      return false;
    } finally {
      busy = false;
    }
  }
  return { save, NOT_MADE };
})();
