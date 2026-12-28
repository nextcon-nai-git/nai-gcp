"use client";

import { useState } from "react";

const steps = [
  {
    title: "Organizar a planilha",
    owner: "Coordenação",
    items: [
      "Guarde o original em pasta restrita. Separe a cópia por empregador, unidade, cidade e UF. Preserve a referência de origem e confirme o prazo e o canal de entrega.",
      "Baixe o modelo. Mantenha CPF e CNPJ do empregador como texto para preservar os zeros. Preencha nome, cidade, UF, unidade, tipo e competência (AAAA-MM ou MM/AAAA). Confira cargo e setor.",
      "Use uma linha por atendimento. Vincule os exames complementares ao pedido de origem. Confira separadamente pessoas, atendimentos e exames.",
    ],
    done: "Totais de exames, pessoas e atendimentos separados por unidade.",
  },
  {
    title: "Importar e conferir os cards",
    owner: "Cadastro",
    items: [
      "Use Importar arquivo. Escolha CSV ou XLSX com uma única aba preenchida, sem fórmulas, até 5.000 linhas e 10 MB.",
      "Some prontos, existentes, repetidas e pendentes. Compare com a quantidade de linhas de dados. Confira a primeira ocorrência de cada repetição e só justifique um atendimento distinto com evidência.",
      "Em Ver só pendências, filtre por motivo e confira a linha indicada. Corrija a planilha ou o cadastro. Volte a Mostrar todas as linhas para criar os cards prontos.",
      "O NAI grava até 200 linhas por vez. Para interromper, use Pausar após este lote e mantenha a tela aberta. Retome pelos cards restantes. Se a conexão cair, reimporte o arquivo e confira a prévia.",
    ],
    done: "Cada atendimento tem um card identificado ou uma pendência com responsável e data.",
  },
  {
    title: "Cadastrar e vincular no RD",
    owner: "Relacionamento",
    items: [
      "Separe nome, telefone com DDI e DDD e uma etiqueta neutra do lote. Mantenha CPF, exames e documentos fora do RD.",
      "No RD Conversas, pesquise pelo telefone antes de cadastrar. Confira números compartilhados ou divergentes. Para importação em massa, valide uma amostra no modelo do RD.",
      "Em RD Conversas no NAI, confira contato, cliente e colaborador antes de usar Salvar vínculo. Confirme o destinatário antes de orientar. Registre o retorno ou a próxima tentativa.",
    ],
    done: "Contato vinculado à pessoa certa ou pendência de contato em acompanhamento.",
  },
  {
    title: "Agendar com a clínica",
    owner: "Agendamento",
    items: [
      "Por cidade, confirme a clínica vinculada, exames, preparo, custo, vagas por turno e prazo de devolução do ASO. Confira o local e a equipe nos atendimentos in company.",
      "Combine o horário com o colaborador e obtenha a confirmação da clínica. Em Agendar, informe clínica, data, horário e referência da confirmação.",
      "Oriente cada pessoa sobre local, horário, documentos e preparo. Se a data mudar, reconfirme com ambas as partes e preserve o histórico.",
    ],
    done: "Agenda conciliada por clínica e turno, com confirmação e orientações registradas.",
  },
  {
    title: "Gerar e encaminhar o kit",
    owner: "Operações",
    items: [
      "Confira empregador, vínculo, cargo, setor, tipo de exame, local e protocolos vigentes. Encaminhe divergências para revisão técnica antes de emitir.",
      "No SOC, emita o kit no portal. Em Anexar kit SOC, informe o código da empresa e o pedido e anexe o PDF original. Confira a identidade e o destino antes de enviar o kit ou registrar um envio externo comprovado.",
      "Para o kit próprio autorizado, selecione até 10 colaboradores do mesmo cargo e setor. Confira riscos, exames e médico responsável em Preparar prévia. Use Confirmar e gerar. Confira o envio à parte e preserve a origem do kit.",
    ],
    done: "Kit correto recebido pela clínica ou envio em acompanhamento antes do atendimento.",
  },
  {
    title: "Resgatar, receber e conferir o ASO",
    owner: "Controle de ASOs",
    items: [
      "Confirme com a clínica quem compareceu e registre a data real em Confirmar exame. Em caso de falta, registre o motivo e acompanhe a remarcação.",
      "Para quem compareceu, consulte o canal autorizado e a clínica. Se o ASO faltar, registre o motivo, o prazo acordado e a próxima cobrança.",
      "Em Receber ASO, use o PDF assinado de até 5 MB, com data, origem e referência. Confira pessoa, empregador, CNPJ, tipo, data, assinaturas, legibilidade e versão. Se houver prontuário ou ficha, peça o ASO separado.",
      "Se houver erro, suspenda a entrega e solicite retificação. Valide a via corrigida antes de usar Conferir ASO.",
    ],
    done: "Via correta arquivada por atendimento ou resgate com previsão e responsável.",
  },
  {
    title: "Entregar pelo canal do cliente",
    owner: "Relacionamento e coordenação",
    items: [
      "Com SOCNET, confirme a disponibilização do ASO correto para o empregador e guarde o protocolo. Evite duplicar por e-mail. Mantenha falhas de integração em aberto.",
      "Sem SOCNET, confira CNPJ, unidade, contato autorizado e versão. Use Enviar ASO e encerrar quando o e-mail estiver autorizado. Use Entrega externa apenas com comprovante do envio já realizado ao destinatário indicado.",
      "Confira falhas e devoluções. Se o canal não estiver disponível no NAI, guarde o protocolo em controle restrito e acione a coordenação.",
      "Concilie atendimentos por etapa, faltas, cancelamentos e entregas no fim do turno. Registre responsável e próxima data para cada pendência. Separe a produção comprovada para o faturamento.",
    ],
    done: "Entrega comprovada pelo canal acordado ou exceção identificada para o próximo turno.",
  },
];

const total = steps.reduce((sum, step) => sum + step.items.length, 0);

export function AsoBatchGuide() {
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  return (
    <details className="rounded-xl border bg-card">
      <summary className="cursor-pointer p-4 font-semibold">
        Passo a passo para exames em lote{" "}
        <span className="text-sm font-normal text-muted-foreground">
          · {checked.size} de {total} itens marcados
        </span>
      </summary>
      <div className="space-y-3 px-4 pb-4 text-sm">
        <p>
          Confira cada unidade e turno. As marcações são temporárias e somem ao sair da tela ou
          trocar de cliente ou cidade. Registre cada ação no card correspondente.
        </p>
        <ol className="divide-y">
          {steps.map(({ title, owner, items, done }, index) => (
            <li key={title}>
              <details>
                <summary className="cursor-pointer py-3 font-semibold">
                  {index + 1}. {title}{" "}
                  <span className="font-normal text-muted-foreground">· {owner}</span>
                </summary>
                <ul className="space-y-3">
                  {items.map((item) => (
                    <li key={item}>
                      <label className="flex cursor-pointer items-start gap-3 leading-relaxed">
                        <input
                          type="checkbox"
                          autoComplete="off"
                          checked={checked.has(item)}
                          onChange={(event) => {
                            const marked = event.currentTarget.checked;
                            setChecked((current) => {
                              const next = new Set(current);
                              if (marked) next.add(item);
                              else next.delete(item);
                              return next;
                            });
                          }}
                          className="mt-1 size-4 shrink-0"
                        />
                        <span>{item}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                <p className="my-3 rounded-lg bg-muted p-3">
                  <strong>Antes de avançar</strong> · {done}
                </p>
              </details>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
