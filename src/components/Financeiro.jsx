import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, TrendingUp, TrendingDown, DollarSign, Download, Plus } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  listarLancamentosFinanceiros, TAXAS_PAGAMENTO_LABELS, BANDEIRAS_LABELS,
  lancarDespesa, lancarEntrada, CATEGORIAS_DESPESA_LABELS
} from '../firebase/services';
import { carregarImagemComoBase64 } from '../utils/pdfGenerator';
import { OFICINA_INFO } from '../config/oficina';

// Categorias das entradas manuais (dinheiro que entrou fora de uma OS)
const CATEGORIAS_ENTRADA_LABELS = {
  servico_avulso: 'Serviço avulso',
  venda_peca: 'Venda de peça',
  aporte: 'Aporte / dinheiro adicionado',
  outros: 'Outros'
};

// Data de hoje no fuso LOCAL (toISOString usa UTC e pode errar o dia)
function hojeLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const formVazio = (categoria) => ({ categoria, descricao: '', valor: '', data: hojeLocal() });

// Painel financeiro dedicado — existe pra "justificar" o número de Lucro do Mês
// que aparece no painel principal, mostrando o lançamento por trás de cada
// real: qual OS/placa gerou a entrada, e qual taxa de cartão virou saída.
export default function Financeiro() {
  const [mesRef, setMesRef] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [lancamentos, setLancamentos] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [exportando, setExportando] = useState(false);
  // tipoForm: null (fechado) | 'despesa' | 'entrada'
  const [tipoForm, setTipoForm] = useState(null);
  const [form, setForm] = useState(formVazio('aluguel'));
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    carregar();
  }, [mesRef]);

  async function carregar() {
    setCarregando(true);
    const inicio = new Date(mesRef);
    const fim = new Date(mesRef);
    fim.setMonth(fim.getMonth() + 1);
    fim.setMilliseconds(-1); // último instante do mês corrente
    const lista = await listarLancamentosFinanceiros({ inicio, fim });
    setLancamentos(lista);
    setCarregando(false);
  }

  function mudarMes(delta) {
    setMesRef((prev) => {
      const novo = new Date(prev);
      novo.setMonth(novo.getMonth() + delta);
      return novo;
    });
  }

  function abrirForm(tipo) {
    if (tipoForm === tipo) { setTipoForm(null); return; } // clicar de novo fecha
    const categoriaInicial = tipo === 'entrada'
      ? Object.keys(CATEGORIAS_ENTRADA_LABELS)[0]
      : Object.keys(CATEGORIAS_DESPESA_LABELS)[0];
    setForm(formVazio(categoriaInicial));
    setTipoForm(tipo);
  }

  async function salvarLancamento() {
    if (!form.valor || Number(form.valor) <= 0) return;
    setSalvando(true);
    try {
      if (tipoForm === 'entrada') await lancarEntrada(form);
      else await lancarDespesa(form);
      setTipoForm(null);
      setForm(formVazio(form.categoria));
      await carregar();
    } finally {
      setSalvando(false);
    }
  }

  const entradas = lancamentos.filter((l) => l.tipo === 'entrada').reduce((acc, l) => acc + (l.valor || 0), 0);
  const saidas = lancamentos.filter((l) => l.tipo === 'saida').reduce((acc, l) => acc + (l.valor || 0), 0);
  const lucro = entradas - saidas;

  const nomeMes = mesRef.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  async function exportarPdf() {
    setExportando(true);
    try {
      const docPdf = new jsPDF({ unit: 'mm', format: 'a4' });
      let textoX = 14;
      if (OFICINA_INFO?.logoUrl) {
        try {
          const logoBase64 = await carregarImagemComoBase64(OFICINA_INFO.logoUrl);
          docPdf.addImage(logoBase64, 14, 10, 30, 20);
          textoX = 48;
        } catch (e) {
          console.warn('Não foi possível carregar a logo no relatório:', e);
        }
      }
      docPdf.setFontSize(16);
      docPdf.setFont('helvetica', 'bold');
      docPdf.text(OFICINA_INFO?.nome || 'Oficina', textoX, 18);
      docPdf.setFontSize(11);
      docPdf.setFont('helvetica', 'normal');
      docPdf.text(`Relatório Financeiro — ${nomeMes}`, textoX, 25);
      docPdf.setDrawColor(200);
      docPdf.line(14, 35, 196, 35);

      // Resumo do mês
      docPdf.setFontSize(11);
      docPdf.setFont('helvetica', 'bold');
      docPdf.text('Entradas:', 14, 44);
      docPdf.text('Saídas:', 80, 44);
      docPdf.text('Lucro do mês:', 140, 44);
      docPdf.setFont('helvetica', 'normal');
      docPdf.setTextColor(61, 163, 93); // oil
      docPdf.text(`R$ ${entradas.toFixed(2)}`, 14, 50);
      docPdf.setTextColor(255, 106, 19); // gauge (alerta/saída)
      docPdf.text(`R$ ${saidas.toFixed(2)}`, 80, 50);
      docPdf.setTextColor(225, 4, 4); // vermelho da marca
      docPdf.text(`R$ ${lucro.toFixed(2)}`, 140, 50);
      docPdf.setTextColor(0, 0, 0);

      // Tabela de lançamentos
      const linhas = lancamentos.map((l) => [
        formatarData(l.data),
        l.tipo === 'entrada' ? 'Entrada' : 'Saída',
        l.descricao || '',
        l.placa || '—',
        rotuloCategoria(l),
        `${l.tipo === 'entrada' ? '+' : '-'} R$ ${Number(l.valor || 0).toFixed(2)}`
      ]);

      autoTable(docPdf, {
        startY: 58,
        head: [['Data', 'Tipo', 'Descrição', 'Placa', 'Categoria/Pagamento', 'Valor']],
        body: linhas,
        theme: 'grid',
        headStyles: { fillColor: [225, 4, 4] },
        styles: { fontSize: 8.5 },
        columnStyles: { 5: { halign: 'right' } }
      });

      docPdf.save(`financeiro_${mesRef.getFullYear()}_${String(mesRef.getMonth() + 1).padStart(2, '0')}.pdf`);
    } finally {
      setExportando(false);
    }
  }