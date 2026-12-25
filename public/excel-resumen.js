// excel-resumen.js - Excel resumido de ventas: tipos de producto, arepas y gráficas
//
// La librería xlsx gratuita no sabe crear gráficas, por eso el archivo se arma aquí.
// Son gráficas de Excel de verdad: leen las tablas y cambian al filtrarlas.
//
// Uso: ExcelResumen.crear({ pedidos, menu, periodo, netoDe }) -> Uint8Array (.xlsx)
(function (global) {
  const TIPOS = ['Arepas', 'Mini arepas', 'Combos', 'Bebidas', 'Extras', 'Otros'];
  const COLORES = { 'Arepas': 'F59E0B', 'Mini arepas': 'FCD34D', 'Combos': '9A3412', 'Bebidas': '0284C7', 'Extras': '65A30D', 'Otros': '78716C' };

  // ---------- Clasificar productos ----------
  const limpio = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const contiene = (lista, n) => (lista || []).some(x => limpio(x.nombre) === n);
  function tipoDe(it, menu) {
    const n = limpio(it && it.nombre);
    if (n.startsWith('extra:')) return 'Extras';
    if (String((it && it.desc) || '').includes('Bebida') || contiene(menu.bebidas, n)) return 'Bebidas';
    if (/\bcombo\b|amor y amistad/.test(n)) return 'Combos';
    if (/^mini\b/.test(n)) return 'Mini arepas';
    if (contiene(menu.productos, n)) return 'Arepas';
    if (contiene(menu.extras, n)) return 'Extras';
    // Productos que ya no están en el menú (ventas viejas)
    if (/coca|pepsi|\bagua\b|manzana|colombiana|\bpony\b|gaseosa|postobon|\buva\b|cerveza|\bsoda\b|jugo|limonada|\bte\b/.test(n)) return 'Bebidas';
    if (/choclitos|domicilio|empaque|bolsa/.test(n)) return 'Otros';
    return 'Arepas';
  }

  // ---------- Resumir ----------
  function resumir({ pedidos, menu, netoDe }) {
    const productos = new Map();
    const dosDig = n => String(n).padStart(2, '0');
    const fecha = p => new Date(Number(p.timestamp) || Date.now());
    const claveDia = d => `${d.getFullYear()}-${dosDig(d.getMonth() + 1)}-${dosDig(d.getDate())}`;
    const dias = new Set(pedidos.map(p => claveDia(fecha(p))));
    // Un día se muestra por horas; hasta mes y medio por días; más, por meses
    const grupo = dias.size <= 1 ? 'Hora' : dias.size <= 45 ? 'Día' : 'Mes';
    const claveDe = d => grupo === 'Hora' ? dosDig(d.getHours()) : grupo === 'Día' ? claveDia(d) : claveDia(d).slice(0, 7);
    const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const nombreClave = k => {
      if (grupo === 'Hora') return `${Number(k) % 12 || 12} ${Number(k) < 12 ? 'a. m.' : 'p. m.'}`;
      const [y, m, d] = k.split('-').map(Number);
      return grupo === 'Mes' ? `${MESES[m - 1]} ${y}` : `${DIAS[new Date(y, m - 1, d).getDay()]} ${d} ${MESES[m - 1]}`;
    };
    const fechas = new Map();
    const r = { ventaProductos: 0, envios: 0, bruto: 0, neto: 0, pedidos: pedidos.length, cortesias: 0 };

    pedidos.forEach(p => {
      const cortesia = String(p.metodoPago || '').includes('Pauta');
      const k = claveDe(fecha(p));
      if (!fechas.has(k)) fechas.set(k, { nombre: nombreClave(k), pedidos: 0, neto: 0, tipos: {} });
      const f = fechas.get(k);
      const sumar = (nombre, tipo, valor) => {
        const visible = String(nombre || 'Sin nombre').replace(/^extra:\s*/i, '').trim();
        const clave = tipo + '|' + limpio(visible);
        if (!productos.has(clave)) {
          const oficial = [...(menu.productos || []), ...(menu.bebidas || []), ...(menu.extras || [])].find(x => limpio(x.nombre) === limpio(visible));
          const n = (tipo === 'Extras' ? 'Extra ' : '') + ((oficial && oficial.nombre) || visible);
          productos.set(clave, { nombre: n.charAt(0).toUpperCase() + n.slice(1), tipo, unidades: 0, ventas: 0 });
        }
        const x = productos.get(clave);
        x.unidades++; x.ventas += valor;
        f.tipos[tipo] = (f.tipos[tipo] || 0) + 1;
        r.ventaProductos += valor;
      };
      (p.items || []).forEach(it => {
        if (!it) return;
        let precio = Number(it.precio) || 0; // ya incluye los extras: se separan
        (it.extras || []).forEach(e => {
          const pe = Math.min(precio, (typeof e === 'object' && e && Number(e.precio)) || 0);
          precio -= pe;
          sumar(typeof e === 'object' && e ? e.nombre : e, 'Extras', cortesia ? 0 : pe);
        });
        sumar(it.nombre, tipoDe(it, menu), cortesia ? 0 : precio);
      });
      if (cortesia) r.cortesias++;
      const total = Number(p.total) || 0, neto = netoDe(p);
      if (!cortesia) r.envios += Number(p.costoEnvio) || 0;
      r.bruto += total; r.neto += neto;
      f.pedidos++; f.neto += neto;
    });

    r.comision = r.bruto - r.neto;
    r.descuentos = r.ventaProductos + r.envios - r.bruto;
    r.productos = [...productos.values()].sort((a, b) => TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo) || b.unidades - a.unidades || b.ventas - a.ventas);
    r.tipos = TIPOS.filter(t => r.productos.some(p => p.tipo === t));
    r.grupo = grupo;
    r.fechas = [...fechas.keys()].sort().map(k => fechas.get(k));
    r.unidades = t => r.productos.filter(p => p.tipo === t).reduce((a, p) => a + p.unidades, 0);
    r.ventas = t => r.productos.filter(p => p.tipo === t).reduce((a, p) => a + p.ventas, 0);
    return r;
  }

  // ---------- Piezas del archivo ----------
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = 'http://schemas.openxmlformats.org/';
  const RID = NS + 'officeDocument/2006/relationships';
  const letra = c => String.fromCharCode(64 + c);

  // Estilos (posición en cellXfs)
  const E = { normal: 0, titulo: 1, sub: 2, cabeza: 3, cabezaNum: 4, texto: 5, num: 6, dinero: 7, pct: 8, tTexto: 9, tNum: 10, tDinero: 11, tPct: 12, seccion: 13, nota: 14 };
  const estilos = () => {
    const xf = (num, font, fill, borde, al) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${borde}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${al ? ` applyAlignment="1"><alignment ${al}/></xf>` : '/>'}`;
    const fuente = (tam, color, extra = '') => `<font>${extra}<sz val="${tam}"/><color rgb="FF${color}"/><name val="Calibri"/><family val="2"/></font>`;
    return `${XML}<styleSheet xmlns="${NS}spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;\\ #,##0;\\-&quot;$&quot;\\ #,##0"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts>
<fonts count="7">${fuente(11, '292524')}${fuente(20, '1C1917', '<b/>')}${fuente(11, '78716C')}${fuente(11, 'FFFFFF', '<b/>')}${fuente(11, '1C1917', '<b/>')}${fuente(13, 'B45309', '<b/>')}${fuente(10, '78716C', '<i/>')}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF292524"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill></fills>
<borders count="3"><border/><border><left/><right/><top/><bottom style="thin"><color rgb="FFE7E5E4"/></bottom><diagonal/></border><border><left/><right/><top style="medium"><color rgb="FFF59E0B"/></top><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="15">${[
      xf(0, 0, 0, 0), xf(0, 1, 0, 0), xf(0, 2, 0, 0), xf(0, 3, 2, 0), xf(0, 3, 2, 0, 'horizontal="right"'),
      xf(0, 0, 0, 1), xf(3, 0, 0, 1), xf(164, 0, 0, 1), xf(165, 0, 0, 1),
      xf(0, 4, 3, 2), xf(3, 4, 3, 2), xf(164, 4, 3, 2), xf(165, 4, 3, 2), xf(0, 5, 0, 0), xf(0, 6, 0, 0)].join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  };

  // Hoja: filas = { n: [[valor | {f, v}, estilo], ...] }
  function hojaXML({ filas, anchos, congelar, tabla, horizontal }) {
    const celda = (n, c, [v, s]) => {
      const ref = `${letra(c)}${n}`;
      if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${s}"/>`;
      if (typeof v === 'object') return `<c r="${ref}" s="${s}"><f>${esc(v.f)}</f><v>${v.v}</v></c>`;
      if (typeof v === 'number') return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    };
    return `${XML}<worksheet xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${RID}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView showGridLines="0" workbookViewId="0">${congelar ? `<pane ySplit="${congelar}" topLeftCell="A${congelar + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18" customHeight="1"/>
<cols>${anchos.map((a, i) => `<col min="${i + 1}" max="${i + 1}" width="${a}" customWidth="1"/>`).join('')}</cols>
<sheetData>${Object.keys(filas).map(Number).sort((a, b) => a - b).map(n => `<row r="${n}"${n === 1 ? ' ht="30" customHeight="1"' : ''}>${filas[n].map((x, i) => x ? celda(n, i + 1, x) : '').join('')}</row>`).join('')}</sheetData>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="${horizontal ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="1"/>
<drawing r:id="rId1"/>${tabla ? '<tableParts count="1"><tablePart r:id="rId2"/></tableParts>' : ''}</worksheet>`;
  }
  const tablaXML = (id, nombre, ref, columnas) => `${XML}<table xmlns="${NS}spreadsheetml/2006/main" id="${id}" name="${nombre}" displayName="${nombre}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/><tableColumns count="${columnas.length}">${columnas.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c)}"/>`).join('')}</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>`;

  // Gráfica de barras. series = [{ nombre, refNombre, color, cats, refCats, vals, refVals }]
  function graficaXML({ titulo, series, acostada, apilada }) {
    const texto = (tam, negrita) => `<a:defRPr sz="${tam}" b="${negrita ? 1 : 0}"><a:solidFill><a:srgbClr val="44403C"/></a:solidFill></a:defRPr>`;
    const fmt = '#,##0';
    const ser = series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${esc(s.refNombre)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.nombre)}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>${!acostada ? '' : `<c:dLbls><c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${texto(1000, true)}</a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`}<c:cat><c:strRef><c:f>${esc(s.refCats)}</c:f><c:strCache><c:ptCount val="${s.cats.length}"/>${s.cats.map((v, j) => `<c:pt idx="${j}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${esc(s.refVals)}</c:f><c:numCache><c:formatCode>${fmt}</c:formatCode><c:ptCount val="${s.vals.length}"/>${s.vals.map((v, j) => `<c:pt idx="${j}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val></c:ser>`).join('');
    const ejeTxt = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${texto(1000)}</a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr>`;
    return `${XML}<c:chartSpace xmlns:c="${NS}drawingml/2006/chart" xmlns:a="${NS}drawingml/2006/main" xmlns:r="${RID}"><c:roundedCorners val="0"/><c:chart>
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${texto(1400, true)}</a:pPr><a:r><a:rPr lang="es-CO" sz="1400" b="1"><a:solidFill><a:srgbClr val="1C1917"/></a:solidFill></a:rPr><a:t>${esc(titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>
<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="${acostada ? 'bar' : 'col'}"/><c:grouping val="${apilada ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="45"/>${apilada ? '<c:overlap val="100"/>' : ''}<c:axId val="111"/><c:axId val="222"/></c:barChart>
<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${acostada ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${acostada ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln><a:solidFill><a:srgbClr val="D6D3D1"/></a:solidFill></a:ln></c:spPr>${ejeTxt}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="${acostada ? 1 : 0}"/><c:axPos val="${acostada ? 't' : 'l'}"/>${acostada ? '' : '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E7E5E4"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>'}<c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${ejeTxt}<c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
</c:plotArea>${series.length > 1 ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${ejeTxt}</c:legend>` : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E7E5E4"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
  }
  // Ubicación en celdas (desde 0): [col, fila, colFin, filaFin]
  const dibujoXML = cajas => `${XML}<xdr:wsDr xmlns:xdr="${NS}drawingml/2006/spreadsheetDrawing" xmlns:a="${NS}drawingml/2006/main">${cajas.map(([c1, f1, c2, f2], i) => `<xdr:twoCellAnchor editAs="absolute"><xdr:from><xdr:col>${c1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${f1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${f2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Gráfica ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS}drawingml/2006/chart"><c:chart xmlns:c="${NS}drawingml/2006/chart" xmlns:r="${RID}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`).join('')}</xdr:wsDr>`;
  const relsXML = lista => `${XML}<Relationships xmlns="${NS}package/2006/relationships">${lista.map(([tipo, destino], i) => `<Relationship Id="rId${i + 1}" Type="${RID}/${tipo}" Target="${destino}"/>`).join('')}</Relationships>`;

  // Zip sin compresión
  function zip(archivos) {
    const tabla = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = tabla[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const cod = new TextEncoder(), partes = [], central = [];
    let pos = 0;
    const bloque = (firma, campos) => {
      const b = new DataView(new ArrayBuffer(4 + campos.reduce((a, [t]) => a + t, 0)));
      b.setUint32(0, firma, true);
      let o = 4;
      campos.forEach(([t, v]) => { t === 2 ? b.setUint16(o, v, true) : b.setUint32(o, v, true); o += t; });
      return new Uint8Array(b.buffer);
    };
    Object.entries(archivos).forEach(([nombre, texto]) => {
      const n = cod.encode(nombre), d = cod.encode(texto), c = crc(d);
      const comunes = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x5A21], [4, c], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
      const cab = bloque(0x04034b50, comunes);
      central.push(bloque(0x02014b50, [[2, 20], ...comunes, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]), n);
      partes.push(cab, n, d);
      pos += cab.length + n.length + d.length;
    });
    const tamCentral = central.reduce((a, b) => a + b.length, 0), cant = central.length / 2;
    const todo = [...partes, ...central, bloque(0x06054b50, [[2, 0], [2, 0], [2, cant], [2, cant], [4, tamCentral], [4, pos], [2, 0]])];
    const salida = new Uint8Array(todo.reduce((a, b) => a + b.length, 0));
    let o = 0;
    todo.forEach(b => { salida.set(b, o); o += b.length; });
    return salida;
  }

  // ---------- Armar el libro ----------
  function crear({ pedidos, menu, periodo, netoDe }) {
    const r = resumir({ pedidos, menu, netoDe });
    const P0 = 6, P1 = P0 + r.productos.length - 1; // filas de la hoja Productos
    const colP = c => `Productos!$${c}$${P0}:$${c}$${P1}`;

    // --- Hoja Productos ---
    const hp = { 1: [['Productos vendidos', E.titulo]], 2: [['Filtra por tipo o producto con las flechas: el total y la gráfica cambian solos.', E.sub]] };
    const sumaU = r.productos.reduce((a, p) => a + p.unidades, 0);
    hp[3] = [['Total de lo filtrado', E.tTexto], ['', E.tTexto], [{ f: `SUBTOTAL(109,C${P0}:C${P1})`, v: sumaU }, E.tNum], [{ f: `SUBTOTAL(109,D${P0}:D${P1})`, v: r.ventaProductos }, E.tDinero]];
    hp[5] = [['Producto', E.cabeza], ['Tipo', E.cabeza], ['Unidades', E.cabezaNum], ['Ventas', E.cabezaNum]];
    r.productos.forEach((p, i) => { hp[P0 + i] = [[p.nombre, E.texto], [p.tipo, E.texto], [p.unidades, E.num], [p.ventas, E.dinero]]; });

    // --- Hoja Por fecha ---
    const F0 = 5, F1 = F0 + r.fechas.length - 1, nT = r.tipos.length;
    const hf = { 1: [[`Ventas por ${r.grupo.toLowerCase()}`, E.titulo]], 2: [['Unidades de cada tipo y ventas netas (ya restados los descuentos y la comisión de Rappi).', E.sub]] };
    const colsF = [r.grupo, 'Pedidos', ...r.tipos, 'Ventas netas'];
    hf[4] = colsF.map((c, i) => [c, i ? E.cabezaNum : E.cabeza]);
    r.fechas.forEach((f, i) => { hf[F0 + i] = [[f.nombre, E.texto], [f.pedidos, E.num], ...r.tipos.map(t => [f.tipos[t] || 0, E.num]), [f.neto, E.dinero]]; });

    // --- Hoja Resumen ---
    const hr = { 1: [['Ary la arepa · Resumen de ventas', E.titulo]], 2: [[periodo, E.sub]] };
    let n = 4;
    const arepas = r.unidades('Arepas') + r.unidades('Mini arepas');
    hr[n++] = [['Lo principal', E.seccion]];
    const filaNeto = n;
    [['Ventas netas', r.neto, E.dinero], ['Pedidos', r.pedidos, E.num], ['Promedio por pedido', { f: `IF(B${filaNeto + 1}=0,0,B${filaNeto}/B${filaNeto + 1})`, v: r.pedidos ? r.neto / r.pedidos : 0 }, E.dinero],
      ['Arepas vendidas', arepas, E.num]].forEach(([t, v, s]) => { hr[n++] = [[t, E.texto], [v, s]]; });

    n++;
    hr[n++] = [['Por tipo de producto', E.seccion]];
    hr[n++] = [['Tipo', E.cabeza], ['Unidades', E.cabezaNum], ['Ventas', E.cabezaNum], ['% de ventas', E.cabezaNum]];
    const T0 = n, T1 = T0 + nT - 1;
    const pct = (v, total) => (total ? v / total : 0);
    r.tipos.forEach(t => {
      hr[n] = [[t, E.texto], [{ f: `SUMIFS(${colP('C')},${colP('B')},A${n})`, v: r.unidades(t) }, E.num], [{ f: `SUMIFS(${colP('D')},${colP('B')},A${n})`, v: r.ventas(t) }, E.dinero],
        [{ f: `IF(C$${T1 + 1}=0,0,C${n}/C$${T1 + 1})`, v: pct(r.ventas(t), r.ventaProductos) }, E.pct]];
      n++;
    });
    const filaTotalTipos = n;
    hr[n++] = [['Total', E.tTexto], [{ f: `SUM(B${T0}:B${T1})`, v: sumaU }, E.tNum], [{ f: `SUM(C${T0}:C${T1})`, v: r.ventaProductos }, E.tDinero], [{ f: `SUM(D${T0}:D${T1})`, v: r.ventaProductos ? 1 : 0 }, E.tPct]];
    hr[filaNeto + 3][1] = [{ f: `SUMIFS(${colP('C')},${colP('B')},"Arepas")+SUMIFS(${colP('C')},${colP('B')},"Mini arepas")`, v: arepas }, E.num];

    // Las 12 más vendidas; el resto va junto para que el total cuadre
    const orden = r.productos.filter(p => ['Arepas', 'Mini arepas', 'Combos'].includes(p.tipo)).sort((a, b) => b.unidades - a.unidades || b.ventas - a.ventas);
    const top = orden.length > 13 ? orden.slice(0, 12) : orden;
    if (orden.length > 13) {
      const resto = orden.slice(12);
      top.push({ nombre: `Otras (${resto.length})`, unidades: resto.reduce((a, p) => a + p.unidades, 0), ventas: resto.reduce((a, p) => a + p.ventas, 0) });
    }
    let A0 = 0, A1 = 0;
    if (top.length) {
      n++;
      hr[n++] = [['Arepas y combos', E.seccion]];
      hr[n++] = [['Producto', E.cabeza], ['Unidades', E.cabezaNum], ['Ventas', E.cabezaNum], ['% de unidades', E.cabezaNum]];
      A0 = n; A1 = A0 + top.length - 1;
      const u = top.reduce((a, p) => a + p.unidades, 0);
      top.forEach(p => { hr[n] = [[p.nombre, E.texto], [p.unidades, E.num], [p.ventas, E.dinero], [{ f: `B${n}/B$${A1 + 1}`, v: pct(p.unidades, u) }, E.pct]]; n++; });
      hr[n++] = [['Total', E.tTexto], [{ f: `SUM(B${A0}:B${A1})`, v: u }, E.tNum], [{ f: `SUM(C${A0}:C${A1})`, v: top.reduce((a, p) => a + p.ventas, 0) }, E.tDinero], [{ f: `SUM(D${A0}:D${A1})`, v: 1 }, E.tPct]];
    }

    n++;
    hr[n++] = [['De los productos a las ventas netas', E.seccion]];
    const C0 = n;
    hr[n++] = [['Productos vendidos', E.texto], ['', E.texto], [{ f: `C${filaTotalTipos}`, v: r.ventaProductos }, E.dinero]];
    hr[n++] = [['+ Envíos', E.texto], ['', E.texto], [r.envios, E.dinero]];
    hr[n++] = [['− Descuentos', E.texto], ['', E.texto], [-r.descuentos, E.dinero]];
    hr[n++] = [['− Comisión de Rappi', E.texto], ['', E.texto], [-r.comision, E.dinero]];
    hr[n] = [['Ventas netas', E.tTexto], ['', E.tTexto], [{ f: `SUM(C${C0}:C${n - 1})`, v: r.neto }, E.tDinero]];
    hr[filaNeto][1] = [{ f: `C${n}`, v: r.neto }, E.dinero];
    n += 2;
    hr[n++] = [['No incluye pedidos cancelados. Los combos se cuentan aparte de las arepas.', E.nota]];
    if (r.cortesias) hr[n++] = [[`Incluye las unidades de ${r.cortesias} pautas o cortesías, con venta $0.`, E.nota]];

    // --- Gráficas ---
    const nombresF = r.fechas.map(f => f.nombre);
    const consolidada = graficaXML({
      titulo: `Unidades vendidas por ${r.grupo.toLowerCase()} y tipo de producto`, apilada: true,
      series: r.tipos.map((t, i) => { const c = letra(3 + i); return {
        nombre: t, refNombre: `'Por fecha'!$${c}$4`, color: COLORES[t], cats: nombresF, refCats: `'Por fecha'!$A$${F0}:$A$${F1}`,
        vals: r.fechas.map(f => f.tipos[t] || 0), refVals: `'Por fecha'!$${c}$${F0}:$${c}$${F1}` }; })
    });
    const barras = (titulo, hoja, col, cab, a, b, lista) => graficaXML({
      titulo, acostada: true, series: [{ nombre: 'Unidades', refNombre: `${hoja}!$${col}$${cab}`, color: 'F59E0B', cats: lista.map(p => p.nombre), refCats: `${hoja}!$A$${a}:$A$${b}`, vals: lista.map(p => p.unidades), refVals: `${hoja}!$${col}$${a}:$${col}$${b}` }]
    });
    const altoBarras = k => Math.max(12, Math.round(k * 1.4) + 4);
    const cF = colsF.length;
    const netas = graficaXML({
      titulo: `Ventas netas por ${r.grupo.toLowerCase()} ($)`,
      series: [{ nombre: 'Ventas netas', refNombre: `'Por fecha'!$${letra(cF)}$4`, color: 'F59E0B', cats: nombresF, refCats: `'Por fecha'!$A$${F0}:$A$${F1}`, vals: r.fechas.map(f => f.neto), refVals: `'Por fecha'!$${letra(cF)}$${F0}:$${letra(cF)}$${F1}` }]
    });
    const graficas = [consolidada];
    const cajasResumen = [[5, 3, 14, 23]];
    if (top.length) { graficas.push(barras('Arepas y combos más vendidos (unidades)', 'Resumen', 'B', A0 - 1, A0, A1, top)); cajasResumen.push([5, 24, 14, 24 + altoBarras(top.length)]); }
    const iProd = graficas.push(barras('Unidades por producto', 'Productos', 'C', 5, P0, P1, r.productos));
    const iFecha = graficas.push(netas);

    const hojas = ['Resumen', 'Productos', 'Por fecha'];
    const tipoMime = 'application/vnd.openxmlformats-officedocument.';
    const archivos = {
      '[Content_Types].xml': `${XML}<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${tipoMime}spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${tipoMime}spreadsheetml.styles+xml"/>${hojas.map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${tipoMime}spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="${tipoMime}drawing+xml"/>`).join('')}${[1, 2].map(i => `<Override PartName="/xl/tables/table${i}.xml" ContentType="${tipoMime}spreadsheetml.table+xml"/>`).join('')}${graficas.map((g, i) => `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="${tipoMime}drawingml.chart+xml"/>`).join('')}</Types>`,
      '_rels/.rels': relsXML([['officeDocument', 'xl/workbook.xml']]),
      'xl/workbook.xml': `${XML}<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${RID}"><sheets>${hojas.map((h, i) => `<sheet name="${h}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
      'xl/_rels/workbook.xml.rels': relsXML([...hojas.map((h, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]),
      'xl/styles.xml': estilos(),
      'xl/worksheets/sheet1.xml': hojaXML({ filas: hr, anchos: [30, 13, 16, 15, 3], horizontal: true }),
      'xl/worksheets/sheet2.xml': hojaXML({ filas: hp, anchos: [30, 15, 13, 16, 3], congelar: 5, tabla: true }),
      'xl/worksheets/sheet3.xml': hojaXML({ filas: hf, anchos: [16, ...colsF.slice(1, -1).map(() => 13), 16, 3], congelar: 4, tabla: true, horizontal: true }),
      'xl/tables/table1.xml': tablaXML(1, 'TablaProductos', `A5:D${P1}`, ['Producto', 'Tipo', 'Unidades', 'Ventas']),
      'xl/tables/table2.xml': tablaXML(2, 'TablaFechas', `A4:${letra(cF)}${F1}`, colsF),
      'xl/drawings/drawing1.xml': dibujoXML(cajasResumen),
      'xl/drawings/drawing2.xml': dibujoXML([[5, 4, 14, 4 + altoBarras(r.productos.length)]]),
      'xl/drawings/drawing3.xml': dibujoXML([[cF + 1, 3, cF + 11, 23]]),
      'xl/drawings/_rels/drawing1.xml.rels': relsXML(cajasResumen.map((c, i) => ['chart', `../charts/chart${i + 1}.xml`])),
      'xl/drawings/_rels/drawing2.xml.rels': relsXML([['chart', `../charts/chart${iProd}.xml`]]),
      'xl/drawings/_rels/drawing3.xml.rels': relsXML([['chart', `../charts/chart${iFecha}.xml`]])
    };
    hojas.forEach((h, i) => { archivos[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXML([['drawing', `../drawings/drawing${i + 1}.xml`], ...(i ? [['table', `../tables/table${i}.xml`]] : [])]); });
    graficas.forEach((g, i) => { archivos[`xl/charts/chart${i + 1}.xml`] = g; });
    return zip(archivos);
  }

  const api = { crear, resumir, tipoDe, limpio };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ExcelResumen = api;
})(this);
