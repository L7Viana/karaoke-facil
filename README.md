# Karaoke Facil — Karaokê por Voz (Tela Única + Celular Mic via QR Code)

Aplicativo web / **PWA** simples e direto: abra e comece a cantar **sem precisar cadastrar usuário**.

## O que tem nesta versão

- **Tudo em uma única tela:** busca integrada do YouTube no topo, player embutido com **YouTube IFrame API** e monitor vocal ao vivo logo abaixo.
- **Busca do YouTube integrada (sem chave de API):** pesquise direto na tela inicial (com filtro automático `"karaokê"` opcional) ou cole qualquer link do YouTube para tocar na hora.
- **Avaliação exclusiva da voz e desempenho cantando:** analisa em tempo real **Afinação (50%)**, **Sustentação & Controle (25%)** e **Dinâmica & Energia (25%)** — sem jurados, votação ou avaliação externa.
- **Resultado automático com frases engraçadas:** quando a música do YouTube termina (ou ao clicar em **Finalizar e Ver Nota**), o placar abre automaticamente com confetes, som sintetizado e uma frase bem-humorada de acordo com a faixa de nota.
- **Sidebar simples de cantores (não impeditiva):** cadastre e alterne rapidamente quem está cantando na barra lateral — mas o app já vem pronto como **Convidado(a)** para ninguém perder tempo antes de cantar.
- **Celular como microfone sem fio via QR Code:** clique em **Conectar celular (QR Code)**, aponte a câmera do telefone na mesma rede Wi-Fi e ele abre a página `/mic` conectada via WebSocket em tempo real (sem microfonia, pois a análise é feita direto no celular).

## Como rodar localmente

```bash
npm install
npm run dev      # inicia o servidor (API YouTube + WebSocket na porta 3001) e o Vite (5173)
```

## Build e produção

```bash
npm run build
npm start        # serve dist/ + API de busca + WebSocket na porta 3001
```

> **Dica para microfone real no celular:** navegadores móveis (Safari/Chrome) exigem `https://` para liberar o microfone real em endereços de rede local. Para uso completo em festas pelo Wi-Fi, publique o projeto em HTTPS (Render, Railway, Fly.io) ou exponha localmente com um túnel HTTPS (ex.: Cloudflare Tunnel). Mesmo em `http://` local, o pareamento via QR Code funciona e o celular inclui um modo de voz simulada para teste.
