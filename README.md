# Finanças da Família

App de finanças da família: pessoas, contas (titular ≠ quem usa ≠ quem gastou), cartões com parcelas e faturas, transferências que não viram receita/despesa, painel, relatórios anuais e **"Quem deve a quem?"**.

- 📱 **Celular**: site no GitHub Pages, instalável como app (Safari → Compartilhar → *Adicionar à Tela de Início*).
- 💻 **PC**: instalador `.exe` para Windows (ou versão portátil, sem instalar).
- ☁️ **Dados**: Supabase. Celular, PC e outros membros da família veem os mesmos números.

---

## 1. Criar o banco no Supabase (uma vez)

1. Crie uma conta em [supabase.com](https://supabase.com) → **New project** (região *South America (São Paulo)*). Guarde a senha do banco.
2. Abra **SQL Editor** → **New query**, cole **todo** o conteúdo de [`supabase/setup.sql`](supabase/setup.sql) e clique em **Run**. Deve aparecer *Success*.
3. **Authentication → URL Configuration** → *Site URL*: coloque o endereço do GitHub Pages (passo 2), ex.: `https://SEU-USUARIO.github.io/financas-familia/`. Isso faz o link de confirmação de e-mail voltar para o app.
4. Opcional, em **Authentication → Sign In / Providers → Email**:
   - *Confirm email* desligado → entra direto, sem esperar e-mail (o e-mail grátis do Supabase envia poucas mensagens por hora).
   - Depois que todos da família criarem a conta, desligue *Allow new users to sign up*.
5. **Project Settings → API**: copie a *Project URL* e a chave **anon public** (ou *publishable*). **Nunca** use a chave `service_role` no app.

> O código pode ser público: os dados ficam protegidos por login + Row Level Security. Cada família só enxerga os próprios registros, e o app não grava direto nas tabelas, só pelas funções do banco, que validam tudo.

## 2. Publicar no GitHub Pages (celular)

1. No repositório: **Settings → Pages → Source: GitHub Actions**.
2. (Recomendado) **Settings → Secrets and variables → Actions → New repository secret**:
   - `VITE_SUPABASE_URL` = Project URL
   - `VITE_SUPABASE_ANON_KEY` = chave anon/publishable

   Sem os secrets o app também funciona: no primeiro acesso ele pede a URL e a chave (ficam salvas só naquele aparelho).
3. Cada `push` na `main` roda os testes e publica em `https://SEU-USUARIO.github.io/NOME-DO-REPO/` (aba **Actions** mostra o progresso).
4. No iPhone: abra o link no Safari → Compartilhar → **Adicionar à Tela de Início**.

## 3. Gerar o .exe (PC)

- **Actions → App Windows (.exe) → Run workflow**. Ao terminar, baixe o artefato *Financas-da-Familia-Windows* (zip com o instalador `Setup` e a versão `Portatil`).
- Ou crie uma tag (`git tag v1.0.0 && git push --tags`) para gerar uma **Release** com os `.exe` anexados.
- O Windows pode mostrar "O Windows protegeu o computador" porque o app não tem assinatura digital paga: clique em *Mais informações → Executar assim mesmo*.

## 4. Primeiro uso

1. Abra o app → **Criar uma nova conta** (nome, e-mail, senha).
2. **Criar espaço da família**: categorias padrão já vêm prontas.
3. Cadastre **Pessoas** → **Contas** (titular e quem usa) → **Cartões** → lançamentos.
4. Para outro membro entrar: **Ajustes → Gerar código de convite**. A pessoa cria a própria conta, escolhe *Tenho um convite* e digita o código (vale 7 dias, uso único).

## Regras principais

- Dinheiro em centavos inteiros (sem erro de arredondamento).
- Saldo = saldo inicial + lançamentos **confirmados** (pendentes entram só no "previsto").
- Transferência entre contas nunca é receita nem despesa; gera duas pernas ligadas.
- Cartão: cada parcela vira despesa na **data de vencimento** da fatura; pagar a fatura só move dinheiro (não duplica a despesa). Compra no dia do fechamento cai na fatura seguinte.
- "Quem deve a quem?": gasto da pessoa P em conta/cartão de outro titular O ⇒ P deve a O. A transferência de cobertura para conta do próprio titular é só informativa (não conta duas vezes). Reembolsos e acertos manuais abatem.

## Desenvolvimento

```bash
npm install
```

```bash
npm run dev          # Vite + seu projeto Supabase (client/.env.local ou tela de configuração)
```

```bash
npm run dev:local    # sem Supabase: Postgres local + simulador local de Auth/RPC
```

```bash
npm test && npm run test:db   # testes de regras (Postgres local em localhost:5432, usuário tester/tester)
```

```bash
npm run build && npm run test:e2e   # roteiro completo no navegador (Playwright)
```

Estrutura: `supabase/migrations` (schema, RLS e todas as regras em SQL), `client/` (React), `desktop/` (Electron), `tests/db` (testes pelas mesmas funções RPC que o app chama). Detalhes em [CLAUDE.md](CLAUDE.md).
