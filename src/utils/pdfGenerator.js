import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// Biblioteca escolhida: jsPDF + jspdf-autotable.
// Motivo: 100% client-side (funciona offline, sem backend de renderização),
// leve (~250KB), e o autotable resolve muito bem a tabela de itens sem
// precisar de HTML->canvas (mais lento e pesado em tablets de bancada).

// Converte a URL/import de uma imagem (ex: logo importada via Vite) em base64,
// formato que o jsPDF precisa para desenhar a imagem no PDF. Assíncrono porque
// depende de carregar o arquivo (fetch) e ler os bytes (FileReader).
export async function carregarImagemComoBase64(url) {
  const resposta = await fetch(url);
  const blob = await resposta.blob();
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onloadend = () => resolve(leitor.result);
    leitor.onerror = reject;
    leitor.readAsDataURL(blob);
  });
}

const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;

// PDF enviado ao CLIENTE — documento limpo: nome/logo da oficina, o que foi feito
// no veículo (descrição do serviço + peças + serviço técnico, sem fornecedor),
// o valor total e espaço para assinaturas. Informação de fornecedor/garantia fica
// só no app interno (aba "Buscar Placa"), não vai pro documento que o cliente recebe.
// Modelo: cabeçalho em caixa, título "(SEM VALOR FISCAL)", tabela de itens,
// totais e linhas de assinatura (mesmo padrão do orçamento).
// É async por causa do carregamento da logo (se houver) — quem chamar precisa
// usar `await gerarPdfOS(...)`.
// Parâmetro opcional `rotuloPagamento` (ex: 'PIX'): se vier, aparece a faixa
// "Forma de pagamento". Se não vier, a faixa é omitida.
export async function gerarPdfOS({ veiculo, os, oficina, rotuloPagamento }) {
  const docPdf = new jsPDF({ unit: 'mm', format: 'a4' });
  docPdf.setTextColor(0, 0, 0);

  // Cabeçalho em caixa: logo + dados da oficina + número (se existir)
  docPdf.setDrawColor(120);
  docPdf.setLineWidth(0.3);
  docPdf.rect(14, 10, 182, 30);
  let textoX = 18;
  if (oficina?.logoUrl) {
    try {
      const logoBase64 = await carregarImagemComoBase64(oficina.logoUrl);
      docPdf.addImage(logoBase64, 16, 15, 30, 20);
      textoX = 50;
    } catch (e) {
      // Se a logo falhar ao carregar, segue sem ela — não pode travar a emissão do documento.
      console.warn('Não foi possível carregar a logo no PDF:', e);
    }
  }
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(13);
  docPdf.text(oficina?.nome || 'Oficina Pro', textoX, 19);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(9);
  let yc = 25;
  if (oficina?.endereco) {
    docPdf.splitTextToSize(String(oficina.endereco), 105).slice(0, 2).forEach((l) => {
      docPdf.text(l, textoX, yc);
      yc += 4.5;
    });
  }
  if (oficina?.telefone) docPdf.text(String(oficina.telefone), textoX, yc);
  if (os.numero) {
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(11);
    docPdf.text(`Nº ${os.numero}`, 192, 19, { align: 'right' });
  }

  // Título
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(14);
  docPdf.text('ORDEM DE SERVIÇO (SEM VALOR FISCAL)', 105, 49, { align: 'center' });

  // Dados do cliente / veículo
  const campo = (rotulo, valor, x, yy, maxW) => {
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(9);
    docPdf.text(rotulo, x, yy);
    const w = docPdf.getTextWidth(rotulo) + 2;
    docPdf.setFont('helvetica', 'normal');
    docPdf.text(String(valor || '—'), x + w, yy, maxW ? { maxWidth: maxW - w } : undefined);
  };
  let y = 58;
  campo('Mecânico:', os.nome_mecanico, 14, y);
  campo('Data:', formatarData(os.finalizada_em), 120, y);
  y += 6;
  campo('Cliente:', veiculo.cliente_nome, 14, y);
  campo('KM:', os.km_registrado, 120, y);
  y += 6;
  campo('Placa:', veiculo.placa, 14, y);
  campo('Modelo:', [veiculo.marca, veiculo.modelo].filter(Boolean).join(' '), 120, y, 76);
  y += 8;

  // Faixa: forma de pagamento (somente se informada)
  if (rotuloPagamento) {
    docPdf.setFillColor(235, 235, 235);
    docPdf.rect(14, y - 4, 182, 7, 'F');
    campo('Forma de pagamento:', rotuloPagamento, 16, y + 1);
    y += 9;
  }

  // O que foi feito no carro — descrição do serviço registrada na abertura da OS.
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(10);
  docPdf.text('Serviço realizado', 14, y);
  y += 5;
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(9);
  docPdf.splitTextToSize(os.descricao_servico || '—', 182).forEach((linha) => {
    if (y > 250) { docPdf.addPage(); y = 20; }
    docPdf.text(linha, 14, y);
    y += 4.6;
  });
  y += 4;

  // Itens: peças + serviço técnico, sem fornecedor.
  const linhas = [];
  let n = 1;
  let totalPecas = 0;
  (os.itens || []).forEach((i) => {
    const q = Number(i.quantidade) || 0;
    const u = Number(i.preco_unit) || 0;
    totalPecas += q * u;
    linhas.push([String(n++), i.nome_peca, String(q), 'UN', brl(u), brl(q * u)]);
  });
  const servicoTecnico = Number(os.valor_servico_tecnico) || 0;
  if (servicoTecnico > 0) {
    linhas.push([String(n++), 'Serviço técnico', '1', 'SV', brl(servicoTecnico), brl(servicoTecnico)]);
  }
  if (linhas.length > 0) {
    autoTable(docPdf, {
      startY: y,
      head: [['Item', 'Descrição dos itens', 'Qtd', 'UN', 'Valor unit.', 'Valor total']],
      body: linhas,
      theme: 'grid',
      headStyles: { fillColor: [235, 235, 235], textColor: [0, 0, 0], fontStyle: 'bold' },
      styles: { fontSize: 9, lineColor: [180, 180, 180], textColor: [0, 0, 0] },
      columnStyles: {
        0: { cellWidth: 12, halign: 'center' },
        2: { cellWidth: 14, halign: 'center' },
        3: { cellWidth: 12, halign: 'center' },
        4: { cellWidth: 28, halign: 'right' },
        5: { cellWidth: 28, halign: 'right' }
      },
      margin: { left: 14, right: 14, bottom: 40 }
    });
    y = docPdf.lastAutoTable.finalY + 8;
  }
  if (y > 212) { docPdf.addPage(); y = 20; }

  // Observação (esquerda) — ex: item identificado mas que o cliente optou por não
  // consertar agora; fica registrada por escrito como respaldo para a oficina.
  if (os.observacao) {
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(9);
    docPdf.text('Observação:', 14, y);
    docPdf.setFont('helvetica', 'normal');
    docPdf.text(docPdf.splitTextToSize(os.observacao, 105).slice(0, 8), 14, y + 5);
  }

  // Totais (direita)
  const total = os.valor_total != null ? Number(os.valor_total) : totalPecas + servicoTecnico;
  const linhaTot = (rotulo, valor, yy, destaque) => {
    docPdf.setFont('helvetica', destaque ? 'bold' : 'normal');
    docPdf.setFontSize(destaque ? 11 : 9);
    docPdf.text(rotulo, 130, yy);
    docPdf.text(valor, 196, yy, { align: 'right' });
  };
  linhaTot('Peças:', brl(totalPecas), y);
  linhaTot('Serviço técnico:', brl(servicoTecnico), y + 6);
  docPdf.setDrawColor(150);
  docPdf.line(130, y + 9, 196, y + 9);
  linhaTot('Total:', brl(total), y + 15, true);

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(8);
  docPdf.text('Obrigado pela confiança!', 14, 270);

  // Espaço para assinaturas
  const ys = 260;
  docPdf.setDrawColor(0);
  docPdf.setLineWidth(0.3);
  docPdf.line(20, ys, 95, ys);
  docPdf.line(115, ys, 190, ys);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(9);
  docPdf.text('Ass. Vendedor', 57.5, ys + 5, { align: 'center' });
  docPdf.text('Ass. Cliente', 152.5, ys + 5, { align: 'center' });

  // Rodapé em todas as páginas: sem valor fiscal, emissão e paginação
  const paginas = docPdf.getNumberOfPages();
  const emissao = new Date().toLocaleString('pt-BR');
  for (let i = 1; i <= paginas; i++) {
    docPdf.setPage(i);
    docPdf.setDrawColor(200);
    docPdf.line(14, 276, 196, 276);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(9);
    docPdf.setTextColor(150, 0, 0);
    docPdf.text('DOCUMENTO SEM VALOR FISCAL', 105, 281, { align: 'center' });
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(7);
    docPdf.setTextColor(100, 100, 100);
    docPdf.text('Este documento não substitui nota fiscal e não possui validade fiscal ou tributária.', 105, 285, { align: 'center' });
    docPdf.text(`Emissão: ${emissao}`, 14, 291);
    docPdf.text(`Página ${i} de ${paginas}`, 196, 291, { align: 'right' });
    docPdf.setTextColor(0, 0, 0);
  }

  return docPdf; // quem chamou decide: docPdf.save(...) ou docPdf.output('blob')
}

function formatarData(timestampOuData) {
  if (!timestampOuData) return '—';
  const data = timestampOuData.toDate ? timestampOuData.toDate() : new Date(timestampOuData);
  return data.toLocaleDateString('pt-BR');
}
