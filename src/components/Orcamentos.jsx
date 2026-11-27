import React, { useEffect, useState } from 'react';
import { Plus, FileDown, MessageCircle, Check, X, Pencil, Trash2, Wrench } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  listarOrcamentos, criarOrcamento, atualizarOrcamento, atualizarStatusOrcamento,
  excluirOrcamento, calcularTotais, timestampParaInput
} from '../firebase/orcamentosService';
import { carregarImagemComoBase64 } from '../utils/pdfGenerator';
import { OFICINA_INFO } from '../config/oficina';
import { abrirNovaOS, listarClientes, buscarVeiculoPorPlaca } from '../firebase/services';

const STATUS = {
  pendente: { label: 'Pendente', cls: 'text-gauge-500 border-gauge-500' },
  aprovado: { label: 'Aprovado', cls: 'text-oil-400 border-oil-500' },
  recusado: { label: 'Recusado', cls: 'text-red-400 border-red-500' },
  convertido: { label: 'Virou OS', cls: 'text-torque-300 border-torque-500' }
};
const FORMAS = ['A combinar', 'PIX', 'Débito', 'Crédito', 'Dinheiro'];

// ---------- datas (sempre no fuso LOCAL) ----------
const p2 = (n) => String(n).padStart(2, '0');
const strData = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hojeLocal = () => strData(new Date());
const somarDias = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return strData(d); };

function formatarData(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('pt-BR');
}
const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
const numeroFmt = (n) => String(n || 0).padStart(4, '0');

const novoForm = () => ({
  clienteNome: '', telefone: '', placa: '', modelo: '', atendente: '', descricao: '',
  valorServico: '', acrescimo: '', desconto: '', formaPagamento: 'A combinar',
  observacoes: '', data: hojeLocal(), validade: somarDias(7), itens: []
});
const novoItem = () => ({ nome: '', quantidade: '1', valorUnit: '', custoUnit: '' });

// ---------- PDF (modelo: cabeçalho em caixa, tabela de itens, totais e assinaturas) ----------
async function gerarPdfOrcamento(o) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  pdf.setTextColor(0, 0, 0);

  // Cabeçalho em caixa: logo + dados da oficina + número
  pdf.setDrawColor(120);
  pdf.setLineWidth(0.3);
  pdf.rect(14, 10, 182, 30);
  let textoX = 18;
  if (OFICINA_INFO?.logoUrl) {
    try {
      const logo = await carregarImagemComoBase64(OFICINA_INFO.logoUrl);
      pdf.addImage(logo, 16, 15, 30, 20);
      textoX = 50;
    } catch (e) {
      console.warn('Não foi possível carregar a logo:', e);
    }
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text(OFICINA_INFO?.nome || 'Oficina', textoX, 19);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  let yc = 25;
  if (OFICINA_INFO?.endereco) {
    pdf.splitTextToSize(String(OFICINA_INFO.endereco), 105).slice(0, 2).forEach((l) => { pdf.text(l, textoX, yc); yc += 4.5; });
  }
  if (OFICINA_INFO?.telefone) pdf.text(String(OFICINA_INFO.telefone), textoX, yc);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.text(`Nº ${numeroFmt(o.numero)}`, 192, 19, { align: 'right' });

  // Título
  pdf.setFontSize(14);
  pdf.text('ORÇAMENTO (SEM VALOR FISCAL)', 105, 49, { align: 'center' });

  // Dados do cliente
  const campo = (rotulo, valor, x, yy, maxW) => {
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9);
    pdf.text(rotulo, x, yy);
    const w = pdf.getTextWidth(rotulo) + 2;
    pdf.setFont('helvetica', 'normal');
    pdf.text(String(valor || '—'), x + w, yy, maxW ? { maxWidth: maxW - w } : undefined);
  };
  let y = 58;
  campo('Vendedor:', o.atendente, 14, y);   campo('Data:', formatarData(o.data), 120, y);
  y += 6;
  campo('Cliente:', o.clienteNome, 14, y);  campo('Válido até:', formatarData(o.validade), 120, y);
  y += 6;
  campo('Telefone:', o.telefone, 14, y);
  campo('Veículo:', [o.placa, o.modelo].filter(Boolean).join(' · '), 120, y, 76);
  y += 8;

  // Faixa: forma de pagamento
  pdf.setFillColor(235, 235, 235);
  pdf.rect(14, y - 4, 182, 7, 'F');
  campo('Forma de pagamento:', o.formaPagamento || 'A combinar', 16, y + 1);
  y += 9;

  // Tabela de itens (serviço + peças)
  const linhas = [];
  let n = 1;
  if (o.valorServico > 0 || o.descricao) {
    linhas.push([String(n++), `Serviço: ${o.descricao || '—'}`, '1', 'SV', brl(o.valorServico), brl(o.valorServico)]);
  }
  (o.itens || []).forEach((i) => {
    linhas.push([String(n++), i.nome, String(i.quantidade), 'UN', brl(i.valorUnit), brl(i.quantidade * i.valorUnit)]);
  });
  autoTable(pdf, {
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
  y = pdf.lastAutoTable.finalY + 8;
  if (y > 212) { pdf.addPage(); y = 20; }

  // Observação (esquerda) + totais (direita)
  if (o.observacoes) {
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9);
    pdf.text('Observação:', 14, y);
    pdf.setFont('helvetica', 'normal');
    pdf.text(pdf.splitTextToSize(o.observacoes, 105), 14, y + 5);
  }
  const bruto = o.totalBruto ?? ((o.valorServico || 0) + (o.totalPecas || 0));
  const linhaTot = (rotulo, valor, yy, destaque) => {
    pdf.setFont('helvetica', destaque ? 'bold' : 'normal');
    pdf.setFontSize(destaque ? 11 : 9);
    pdf.text(rotulo, 130, yy);
    pdf.text(valor, 196, yy, { align: 'right' });
  };
  linhaTot('Total bruto:', brl(bruto), y);
  linhaTot('Acréscimos (+):', brl(o.acrescimo), y + 6);
  linhaTot('Descontos (-):', brl(o.desconto), y + 12);
  pdf.setDrawColor(150);
  pdf.line(130, y + 15, 196, y + 15);
  linhaTot('Total líquido:', brl(o.total), y + 21, true);

  // Espaço para assinaturas
  const ys = 260;
  pdf.setDrawColor(0);
  pdf.setLineWidth(0.3);
  pdf.line(20, ys, 95, ys);
  pdf.line(115, ys, 190, ys);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.text('Ass. Vendedor', 57.5, ys + 5, { align: 'center' });
  pdf.text('Ass. Cliente', 152.5, ys + 5, { align: 'center' });

  // Rodapé em todas as páginas: sem valor fiscal, emissão e paginação
  const paginas = pdf.getNumberOfPages();
  const emissao = new Date().toLocaleString('pt-BR');
  for (let i = 1; i <= paginas; i++) {
    pdf.setPage(i);
    pdf.setDrawColor(200);
    pdf.line(14, 276, 196, 276);
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(150, 0, 0);
    pdf.text('DOCUMENTO SEM VALOR FISCAL', 105, 281, { align: 'center' });
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(100, 100, 100);
    pdf.text('Este documento não substitui nota fiscal e não possui validade fiscal ou tributária.', 105, 285, { align: 'center' });
    pdf.text(`Emissão: ${emissao}`, 14, 291);
    pdf.text(`Página ${i} de ${paginas}`, 196, 291, { align: 'right' });
    pdf.setTextColor(0, 0, 0);
  }
  pdf.save(`orcamento_${numeroFmt(o.numero)}.pdf`);
}

// ---------- WhatsApp (envio manual, sem API) ----------
function abrirWhatsApp(o) {
  let n = (o.telefone || '').replace(/\D/g, '');
  if (!n) { alert('Este orçamento não tem telefone.'); return; }
  if (n.length <= 11) n = `55${n}`;
  const msg = `Olá ${o.clienteNome}! Segue o orçamento nº ${numeroFmt(o.numero)}` +
    `${o.placa ? ` do veículo ${o.placa}` : ''}: total de ${brl(o.total)}, ` +
    `válido até ${formatarData(o.validade)}. (Baixe o PDF e anexe nesta conversa.)`;
  window.open(`https://wa.me/${n}?text=${encodeURIComponent(msg)}`, '_blank');
}

const inputCls = 'w-full mt-0.5 bg-graphite-800 border border-graphite-600 rounded px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-torque-500';
const btnCls = 'flex items-center gap-1 border border-graphite-600 hover:border-torque-500 text-zinc-200 text-xs px-2.5 py-1.5 rounded-card';

export default function Orcamentos({ iniciarComFormulario = false }) {
  const [lista, setLista] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(iniciarComFormulario);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(novoForm());
  const [salvando, setSalvando] = useState(false);
  const [filtro, setFiltro] = useState('todos');
  const [ok, setOk] = useState('');
  const [gerandoId, setGerandoId] = useState(null);

  useEffect(() => { carregar(); }, []);

  async function carregar() {
    setCarregando(true);
    try { setLista(await listarOrcamentos()); setErro(''); }
    catch (e) { setErro(`Não foi possível carregar: ${e.message}`); }
    finally { setCarregando(false); }
  }

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setItem = (idx, k, v) =>
    setForm((f) => ({ ...f, itens: f.itens.map((it, i) => (i === idx ? { ...it, [k]: v } : it)) }));
  const totais = calcularTotais(form);

  function abrirNovo() {
    setEditando(null); setForm(novoForm()); setErro(''); setAberto((v) => !v);
  }

  function editar(o) {
    setEditando(o);
    setForm({
      clienteNome: o.clienteNome || '', telefone: o.telefone || '', placa: o.placa || '',
      modelo: o.modelo || '', atendente: o.atendente || '', descricao: o.descricao || '',
      valorServico: String(o.valorServico || ''),
      acrescimo: o.acrescimo ? String(o.acrescimo) : '', desconto: o.desconto ? String(o.desconto) : '',
      formaPagamento: o.formaPagamento || 'A combinar',
      observacoes: o.observacoes || '', data: timestampParaInput(o.data), validade: timestampParaInput(o.validade),
      itens: (o.itens || []).map((i) => ({ nome: i.nome, quantidade: String(i.quantidade), valorUnit: String(i.valorUnit), custoUnit: i.custoUnit ? String(i.custoUnit) : '' }))
    });
    setAberto(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function salvar() {
    setErro('');
    if (!form.clienteNome.trim()) return setErro('Informe o nome do cliente.');
    if (!form.descricao.trim()) return setErro('Descreva o serviço.');
    if (totais.total <= 0) return setErro('O total do orçamento precisa ser maior que zero.');
    if (!form.data || !form.validade) return setErro('Informe a data e a validade.');
    setSalvando(true);
    try {
      if (editando) await atualizarOrcamento(editando.id, form);
      else await criarOrcamento(form);
      setAberto(false); setEditando(null); setForm(novoForm());
      await carregar();
    } catch (e) { setErro(`Erro ao salvar: ${e.message}`); }
    finally { setSalvando(false); }
  }

  async function mudarStatus(o, status) {
    try { await atualizarStatusOrcamento(o.id, status); await carregar(); }
    catch (e) { setErro(e.message); }
  }

  async function excluir(o) {
    if (!window.confirm(`Excluir o orçamento nº ${numeroFmt(o.numero)}?`)) return;
    try { await excluirOrcamento(o.id); await carregar(); }
    catch (e) { setErro(e.message); }
  }

  // Procura o cliente já cadastrado (por telefone ou nome); se não achar, segue só com nome/telefone
  async function resolverCliente(o) {
    const dig = (t) => String(t || '').replace(/\D/g, '');
    let cliente = null;
    try {
      const clientes = await listarClientes();
      cliente = clientes.find((c) => dig(o.telefone) && dig(c.whatsapp) === dig(o.telefone))
        || clientes.find((c) => String(c.nome || '').trim().toLowerCase() === String(o.clienteNome || '').trim().toLowerCase());
    } catch (e) { /* segue sem vínculo */ }
    return cliente
      ? { cliente_id: cliente.id, cliente_nome: cliente.nome || o.clienteNome, cliente_telefone: cliente.whatsapp || o.telefone }
      : { cliente_id: '', cliente_nome: o.clienteNome, cliente_telefone: o.telefone };
  }

  // Cria a OS (mesma função do "Novo Chamado") a partir do orçamento aprovado
  async function gerarOS(o) {
    setErro(''); setOk('');
    if (!o.placa) { setErro('Este orçamento está sem placa. Toque em Editar, informe a placa e tente de novo.'); return; }
    if (!window.confirm(`Gerar a OS do orçamento nº ${numeroFmt(o.numero)} (placa ${o.placa})?`)) return;
    setGerandoId(o.id);
    try {
      const cliente = await resolverCliente(o);
      let modelo = o.modelo || '';
      let kmAtual = 0;
      try {
        const v = await buscarVeiculoPorPlaca(String(o.placa).toUpperCase());
        if (v) { if (!modelo && v.modelo) modelo = v.modelo; kmAtual = Number(v.km_atual) || 0; }
      } catch (e) { /* placa nova: segue normal */ }

      // Acréscimo/desconto entram no valor do serviço técnico (a OS não tem campo próprio)
      const ajuste = (Number(o.acrescimo) || 0) - (Number(o.desconto) || 0);
      const servico = Math.max(0, (Number(o.valorServico) || 0) + ajuste);
      const notas = [`Gerada do orçamento nº ${numeroFmt(o.numero)}.`];
      if (o.acrescimo) notas.push(`Acréscimo de ${brl(o.acrescimo)} incluído no serviço técnico.`);
      if (o.desconto) notas.push(`Desconto de ${brl(o.desconto)} aplicado no serviço técnico.`);
      if (o.observacoes) notas.push(o.observacoes);

      const itens = (o.itens || []).map((i) => ({
        codigo: '',
        nome_peca: i.nome,
        fornecedor: '',
        quantidade: Number(i.quantidade) || 1,
        preco_unit: Number(i.valorUnit) || 0,
        custo_unit: Number(i.custoUnit) || 0,
        validade_garantia: '',
        garantia_peca_url: '',
        do_estoque: false
      }));

      await abrirNovaOS({
        placa: String(o.placa).toUpperCase(),
        veiculoDados: { ...cliente, modelo, km_atual: kmAtual },
        descricao_servico: o.descricao,
        km_registrado: '',
        itens,
        valor_servico_tecnico: servico,
        nome_mecanico: o.atendente || '',
        observacao: notas.join(' ')
      });
      await atualizarStatusOrcamento(o.id, 'convertido');
      setOk(`OS aberta a partir do orçamento nº ${numeroFmt(o.numero)}. Ela já aparece no Painel.`);
      await carregar();
    } catch (e) {
      setErro(`Não foi possível gerar a OS: ${e.message}`);
    } finally {
      setGerandoId(null);
    }
  }

  const visiveis = lista.filter((o) => filtro === 'todos' || o.status === filtro);
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="font-display text-3xl text-zinc-50 tracking-wide">ORÇAMENTOS</h1>
        <button onClick={abrirNovo}
          className="flex items-center gap-1 bg-torque-500 hover:bg-torque-400 text-graphite-950 font-semibold text-sm px-3 py-2 rounded-card">
          <Plus size={14} /> Novo orçamento
        </button>
      </div>

      {erro && <div className="border border-red-500 text-red-300 text-sm rounded-card px-3 py-2">{erro}</div>}
      {ok && <div className="border border-oil-500 text-oil-400 text-sm rounded-card px-3 py-2">{ok}</div>}

      {aberto && (
        <section className="ticket-edge bg-graphite-900 border border-graphite-700 rounded-card p-4 space-y-3">
          <h2 className="text-sm uppercase text-zinc-500">
            {editando ? `Editando orçamento nº ${numeroFmt(editando.numero)}` : 'Novo orçamento'}
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="text-[10px] text-zinc-500">Cliente *</label>
              <input className={inputCls} value={form.clienteNome} onChange={(e) => set('clienteNome', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Telefone (WhatsApp)</label>
              <input className={inputCls} type="tel" inputMode="tel" value={form.telefone} onChange={(e) => set('telefone', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Placa</label>
              <input className={`${inputCls} uppercase`} value={form.placa} onChange={(e) => set('placa', e.target.value.toUpperCase())} /></div>
            <div><label className="text-[10px] text-zinc-500">Modelo</label>
              <input className={inputCls} value={form.modelo} onChange={(e) => set('modelo', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Vendedor / atendente</label>
              <input className={inputCls} value={form.atendente} onChange={(e) => set('atendente', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Forma de pagamento</label>
              <select className={inputCls} value={form.formaPagamento} onChange={(e) => set('formaPagamento', e.target.value)}>
                {FORMAS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select></div>
            <div><label className="text-[10px] text-zinc-500">Data</label>
              <input className={inputCls} type="date" value={form.data} onChange={(e) => set('data', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Válido até</label>
              <input className={inputCls} type="date" value={form.validade} onChange={(e) => set('validade', e.target.value)} /></div>
          </div>

          <div><label className="text-[10px] text-zinc-500">Serviço a executar *</label>
            <textarea rows={3} className={inputCls} value={form.descricao} onChange={(e) => set('descricao', e.target.value)} /></div>

          <div className="grid grid-cols-3 gap-3">
            <div><label className="text-[10px] text-zinc-500">Mão de obra (R$)</label>
              <input className={inputCls} type="number" step="0.01" inputMode="decimal" value={form.valorServico} onChange={(e) => set('valorServico', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Acréscimo (R$)</label>
              <input className={inputCls} type="number" step="0.01" inputMode="decimal" value={form.acrescimo} onChange={(e) => set('acrescimo', e.target.value)} /></div>
            <div><label className="text-[10px] text-zinc-500">Desconto (R$)</label>
              <input className={inputCls} type="number" step="0.01" inputMode="decimal" value={form.desconto} onChange={(e) => set('desconto', e.target.value)} /></div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] text-zinc-500">Peças (opcional)</label>
              <button type="button" onClick={() => set('itens', [...form.itens, novoItem()])} className={btnCls}>
                <Plus size={12} /> Peça
              </button>
            </div>
            <div className="space-y-2">
              {form.itens.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input className={`${inputCls} !mt-0 col-span-12 sm:col-span-4`} placeholder="Peça" value={it.nome} onChange={(e) => setItem(idx, 'nome', e.target.value)} />
                  <input className={`${inputCls} !mt-0 col-span-3 sm:col-span-2`} type="number" min="1" inputMode="numeric" placeholder="Qtd" value={it.quantidade} onChange={(e) => setItem(idx, 'quantidade', e.target.value)} />
                  <input className={`${inputCls} !mt-0 col-span-4 sm:col-span-2`} type="number" step="0.01" inputMode="decimal" placeholder="Venda unit." value={it.valorUnit} onChange={(e) => setItem(idx, 'valorUnit', e.target.value)} />
                  <input className={`${inputCls} !mt-0 col-span-4 sm:col-span-3`} type="number" step="0.01" inputMode="decimal" placeholder="Custo unit. (interno)" value={it.custoUnit} onChange={(e) => setItem(idx, 'custoUnit', e.target.value)} />
                  <button type="button" onClick={() => set('itens', form.itens.filter((_, i) => i !== idx))}
                    className="col-span-1 flex justify-center text-red-400 hover:text-red-300"><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          </div>

          <div><label className="text-[10px] text-zinc-500">Observação</label>
            <input className={inputCls} value={form.observacoes} onChange={(e) => set('observacoes', e.target.value)} /></div>

          <div className="bg-graphite-800 rounded-card p-3 text-sm space-y-1">
            <div className="flex justify-between text-zinc-400"><span>Mão de obra</span><span>{brl(totais.valorServico)}</span></div>
            <div className="flex justify-between text-zinc-400"><span>Peças</span><span>{brl(totais.totalPecas)}</span></div>
            <div className="flex justify-between text-zinc-400"><span>Acréscimo (+)</span><span>{brl(totais.acrescimo)}</span></div>
            <div className="flex justify-between text-zinc-400"><span>Desconto (-)</span><span>{brl(totais.desconto)}</span></div>
            <div className="flex justify-between font-semibold text-zinc-50 pt-1 border-t border-graphite-600"><span>Total líquido</span><span>{brl(totais.total)}</span></div>
          </div>

          <div className="flex gap-2">
            <button onClick={salvar} disabled={salvando}
              className="bg-torque-500 hover:bg-torque-400 disabled:opacity-40 text-graphite-950 font-semibold text-sm px-4 py-2 rounded-card">
              {salvando ? 'Salvando...' : 'Salvar orçamento'}
            </button>
            <button onClick={() => { setAberto(false); setEditando(null); }}
              className="border border-graphite-600 text-zinc-300 text-sm px-4 py-2 rounded-card">Cancelar</button>
          </div>
        </section>
      )}

      <div className="flex gap-2 overflow-x-auto">
        {[['todos', 'Todos'], ['pendente', 'Pendentes'], ['aprovado', 'Aprovados'], ['recusado', 'Recusados'], ['convertido', 'Viraram OS']].map(([k, l]) => (
          <button key={k} onClick={() => setFiltro(k)}
            className={`px-3 py-1 rounded-full text-xs whitespace-nowrap border ${filtro === k ? 'border-torque-500 text-torque-300' : 'border-graphite-700 text-zinc-400'}`}>{l}</button>
        ))}
      </div>

      {carregando && <p className="text-center text-zinc-500 py-6">Carregando...</p>}
      {!carregando && visiveis.length === 0 && <p className="text-center text-zinc-500 py-6">Nenhum orçamento.</p>}

      <div className="space-y-3">
        {visiveis.map((o) => (
          <div key={o.id} className="bg-graphite-900 border border-graphite-700 rounded-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-zinc-100 font-medium">#{numeroFmt(o.numero)} · {o.clienteNome}</p>
                <p className="text-xs text-zinc-500">
                  {o.placa ? <span className="font-mono text-torque-300">{o.placa}</span> : 'Sem placa'}
                  {o.modelo && ` · ${o.modelo}`} · {formatarData(o.data)} · válido até {formatarData(o.validade)}
                </p>
                <p className="text-sm text-zinc-400 mt-1 line-clamp-2">{o.descricao}</p>
              </div>
              <div className="text-right shrink-0">
                <p className="font-display text-2xl text-zinc-50">{brl(o.total)}</p>
                <span className={`inline-block text-[10px] uppercase border rounded-full px-2 py-0.5 ${STATUS[o.status]?.cls}`}>
                  {STATUS[o.status]?.label || o.status}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 mt-3">
              <button onClick={() => gerarPdfOrcamento(o)} className={btnCls}><FileDown size={13} /> PDF</button>
              <button onClick={() => abrirWhatsApp(o)} className={btnCls}><MessageCircle size={13} /> WhatsApp</button>
              {(o.status === 'pendente' || o.status === 'aprovado') && (
                <button onClick={() => editar(o)} className={btnCls}><Pencil size={13} /> Editar</button>
              )}
              {o.status === 'pendente' && (<>
                <button onClick={() => mudarStatus(o, 'aprovado')} className={`${btnCls} !border-oil-500 !text-oil-400`}><Check size={13} /> Aprovar</button>
                <button onClick={() => mudarStatus(o, 'recusado')} className={`${btnCls} !border-red-500 !text-red-400`}><X size={13} /> Recusar</button>
              </>)}
              {o.status === 'aprovado' && (
                <button onClick={() => gerarOS(o)} disabled={gerandoId === o.id}
                  className={`${btnCls} !border-torque-500 !text-torque-400 disabled:opacity-40`}>
                  <Wrench size={13} /> {gerandoId === o.id ? 'Gerando...' : 'Gerar OS'}
                </button>
              )}
              {(o.status === 'aprovado' || o.status === 'recusado') && (
                <button onClick={() => mudarStatus(o, 'pendente')} className={btnCls}>Voltar p/ pendente</button>
              )}
              <button onClick={() => excluir(o)} className={`${btnCls} !text-red-400`}><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}