(() => {
  // Pure-JS ISO/IEC 18004 QR Code generator (Byte mode, ECC Level M, Versions 1-10).
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let val = 1;
    for (let i = 0; i < 255; i += 1) {
      GF_EXP[i] = val;
      GF_LOG[val] = i;
      val <<= 1;
      if (val & 0x100) val ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  }

  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

  const rsGenerator = degree => {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  };

  const rsCompute = (data, ecCount) => {
    const gen = rsGenerator(ecCount);
    const work = new Uint8Array(data.length + ecCount);
    work.set(data, 0);
    for (let i = 0; i < data.length; i += 1) {
      const lead = work[i];
      if (lead === 0) continue;
      for (let j = 1; j < gen.length; j += 1) {
        work[i + j] ^= gfMul(gen[j], lead);
      }
    }
    return work.slice(data.length);
  };

  // [version, ecPerBlock, g1Count, g1Data, g2Count, g2Data, alignmentCenters]
  const VERSIONS_M = [
    [1, 10, 1, 16, 0, 0, []],
    [2, 16, 1, 28, 0, 0, [6, 18]],
    [3, 26, 1, 44, 0, 0, [6, 22]],
    [4, 18, 2, 32, 0, 0, [6, 26]],
    [5, 24, 2, 43, 0, 0, [6, 30]],
    [6, 16, 4, 27, 0, 0, [6, 34]],
    [7, 18, 4, 31, 0, 0, [6, 22, 38]],
    [8, 22, 2, 38, 2, 39, [6, 24, 42]],
    [9, 22, 3, 36, 2, 37, [6, 26, 46]],
    [10, 26, 4, 43, 1, 44, [6, 28, 50]]
  ];

  const encodeBytes = text => {
    const bytes = new TextEncoder().encode(String(text || ''));
    let spec = null;
    for (const candidate of VERSIONS_M) {
      const countBits = candidate[0] >= 10 ? 16 : 8;
      const totalDataBytes = candidate[2] * candidate[3] + candidate[4] * candidate[5];
      const requiredBits = 4 + countBits + bytes.length * 8;
      if (requiredBits <= totalDataBytes * 8) {
        spec = candidate;
        break;
      }
    }
    if (!spec) {
      throw new Error('URL is too long for QR code generation (max 213 bytes).');
    }

    const [version, ecPerBlock, g1Count, g1Data, g2Count, g2Data, alignCenters] = spec;
    const totalDataBytes = g1Count * g1Data + g2Count * g2Data;
    const countBits = version >= 10 ? 16 : 8;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, countBits);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = totalDataBytes * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (data.length < totalDataBytes) {
      data.push(padBytes[padIdx % 2]);
      padIdx += 1;
    }

    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1Count; i += 1) {
      const slice = data.slice(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(slice);
      ecBlocks.push(rsCompute(slice, ecPerBlock));
    }
    for (let i = 0; i < g2Count; i += 1) {
      const slice = data.slice(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(slice);
      ecBlocks.push(rsCompute(slice, ecPerBlock));
    }

    const codewords = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i += 1) {
      for (const blk of blocks) {
        if (i < blk.length) codewords.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i += 1) {
      for (const ec of ecBlocks) codewords.push(ec[i]);
    }

    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Int8Array(size)); // 0 empty, 1 light, 2 dark
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      modules[r][c] = dark ? 2 : 1;
      isFunc[r][c] = 1;
    };

    const drawFinder = (top, left) => {
      for (let r = -1; r <= 7; r += 1) {
        for (let c = -1; c <= 7; c += 1) {
          const rr = top + r;
          const cc = left + c;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          const inSquare = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const dark = inSquare && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          setFunc(rr, cc, dark);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (const r of alignCenters) {
      for (const c of alignCenters) {
        if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(r + dr, c + dc, dark);
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i += 1) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Dark module & reserve format info areas
    setFunc(size - 8, 8, true);
    for (let i = 0; i < 9; i += 1) {
      if (i !== 6) {
        if (!isFunc[8][i]) setFunc(8, i, false);
        if (!isFunc[i][8]) setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i += 1) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (i !== size - 8 && !isFunc[i][8]) setFunc(i, 8, false);
    }

    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const verBits = (version << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const dark = ((verBits >>> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setFunc(r, c, dark);
        setFunc(c, r, dark);
      }
    }

    // Place data bits in zig-zag columns
    let bitIdx = 0;
    const totalCodeBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const pairIndex = right > 6 ? Math.floor((size - 1 - right) / 2) : Math.floor((size - 2 - right) / 2);
      const goUp = pairIndex % 2 === 0;
      for (let step = 0; step < size; step += 1) {
        const r = goUp ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx += 1) {
          const c = right - dx;
          if (isFunc[r][c]) continue;
          let dark = false;
          if (bitIdx < totalCodeBits) {
            const cw = codewords[bitIdx >> 3];
            dark = ((cw >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx += 1;
          }
          modules[r][c] = dark ? 2 : 1;
        }
      }
    }

    const maskPreds = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    ];

    const writeFormat = (grid, maskId) => {
      const dataBits = (0b00 << 3) | maskId; // ECC Level M = 00
      let rem = dataBits;
      for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const fmt = ((dataBits << 10) | rem) ^ 0x5412;
      // Copy 1 (top-left): bits 0..5 down col 8, bit 6 at (7,8), bit 7 at (8,8), bit 8 at (8,7), bits 9..14 left along row 8
      for (let i = 0; i <= 5; i += 1) grid[i][8] = ((fmt >>> i) & 1) ? 2 : 1;
      grid[7][8] = ((fmt >>> 6) & 1) ? 2 : 1;
      grid[8][8] = ((fmt >>> 7) & 1) ? 2 : 1;
      grid[8][7] = ((fmt >>> 8) & 1) ? 2 : 1;
      for (let i = 9; i < 15; i += 1) grid[8][14 - i] = ((fmt >>> i) & 1) ? 2 : 1;

      // Copy 2: bits 0..7 left along row 8 from right edge, bits 8..14 down col 8 at bottom
      for (let i = 0; i < 8; i += 1) grid[8][size - 1 - i] = ((fmt >>> i) & 1) ? 2 : 1;
      for (let i = 8; i < 15; i += 1) grid[size - 15 + i][8] = ((fmt >>> i) & 1) ? 2 : 1;
    };

    const penaltyScore = grid => {
      let score = 0;
      const isDark = (r, c) => grid[r][c] === 2;
      // N1: 5+ consecutive same color in row/col
      for (let r = 0; r < size; r += 1) {
        let runColor = isDark(r, 0);
        let runLen = 1;
        for (let c = 1; c < size; c += 1) {
          const d = isDark(r, c);
          if (d === runColor) runLen += 1;
          else {
            if (runLen >= 5) score += 3 + (runLen - 5);
            runColor = d;
            runLen = 1;
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
      }
      for (let c = 0; c < size; c += 1) {
        let runColor = isDark(0, c);
        let runLen = 1;
        for (let r = 1; r < size; r += 1) {
          const d = isDark(r, c);
          if (d === runColor) runLen += 1;
          else {
            if (runLen >= 5) score += 3 + (runLen - 5);
            runColor = d;
            runLen = 1;
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
      }
      // N2: 2x2 blocks
      for (let r = 0; r < size - 1; r += 1) {
        for (let c = 0; c < size - 1; c += 1) {
          const d = isDark(r, c);
          if (d === isDark(r, c + 1) && d === isDark(r + 1, c) && d === isDark(r + 1, c + 1)) {
            score += 3;
          }
        }
      }
      // N3: 1:1:3:1:1 finder-like pattern with 4 light modules on either side
      const checkFinderPat = line => {
        let hits = 0;
        for (let i = 0; i <= line.length - 11; i += 1) {
          const p1 = !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3] &&
            line[i + 4] && !line[i + 5] && line[i + 6] && line[i + 7] && line[i + 8] && !line[i + 9] && line[i + 10];
          const p2 = line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6] &&
            !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
          if (p1 || p2) hits += 1;
        }
        return hits * 40;
      };
      for (let r = 0; r < size; r += 1) {
        const row = Array.from({ length: size }, (_, c) => isDark(r, c));
        score += checkFinderPat(row);
      }
      for (let c = 0; c < size; c += 1) {
        const col = Array.from({ length: size }, (_, r) => isDark(r, c));
        score += checkFinderPat(col);
      }
      // N4: dark module balance
      let darkCount = 0;
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          if (isDark(r, c)) darkCount += 1;
        }
      }
      const pct = (darkCount * 100) / (size * size);
      const prev5 = Math.floor(pct / 5) * 5;
      const next5 = prev5 + 5;
      score += Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;
      return score;
    };

    let bestGrid = null;
    let bestScore = Infinity;
    for (let maskId = 0; maskId < 8; maskId += 1) {
      const pred = maskPreds[maskId];
      const candidate = modules.map((row, r) => {
        const copy = new Int8Array(row);
        for (let c = 0; c < size; c += 1) {
          if (!isFunc[r][c] && pred(r, c)) {
            copy[c] = copy[c] === 2 ? 1 : 2;
          }
        }
        return copy;
      });
      writeFormat(candidate, maskId);
      const score = penaltyScore(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestGrid = candidate;
      }
    }

    return bestGrid.map(row => Array.from(row, v => v === 2));
  };

  const renderToCanvas = (canvas, text, pixelSize = 512, quietModules = 4) => {
    const matrix = encodeBytes(text);
    const count = matrix.length;
    const totalModules = count + quietModules * 2;
    const scale = Math.max(4, Math.floor(pixelSize / totalModules));
    const dim = totalModules * scale;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quietModules) * scale, (r + quietModules) * scale, scale, scale);
        }
      }
    }
    return canvas;
  };

  const renderToSvg = (svg, text, quietModules = 4) => {
    const matrix = encodeBytes(text);
    const count = matrix.length;
    const total = count + quietModules * 2;
    const parts = [];
    for (let r = 0; r < count; r += 1) {
      let c = 0;
      while (c < count) {
        if (!matrix[r][c]) {
          c += 1;
          continue;
        }
        const start = c;
        while (c < count && matrix[r][c]) c += 1;
        parts.push(`M${start + quietModules},${r + quietModules}h${c - start}v1h-${c - start}z`);
      }
    }
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const bg = svg.ownerDocument.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', '#ffffff');
    const path = svg.ownerDocument.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', parts.join(''));
    path.setAttribute('fill', '#000000');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.replaceChildren(bg, path);
    return svg;
  };

  if (typeof window !== 'undefined') {
    window.gsdQrCode = { encodeBytes, renderToCanvas, renderToSvg };
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { encodeBytes, renderToCanvas, renderToSvg };
  }
})();
