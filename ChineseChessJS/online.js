const ONLINE_GAME_PROTOCOL = 2;

Object.assign(Xiangqi3DApp.prototype, {

  /**
   * Cloudflare Workers 安全中转节点配置（主域名 + 备用 workers.dev 域名）
   * 绝不在前端 HTML/JS 中硬编码任何 TURN/API 账号或密钥！
   */
  getOnlineRelayEndpoints() {
    return [
      'https://chinesechessapi.flowermuyi.me/api/ice',
      'https://chinesechessapi.pinemuyi.workers.dev/api/ice',
      'https://chinesechessapi.flowermuyi.me',
      'https://chinesechessapi.pinemuyi.workers.dev'
    ];
  },

  /**
   * 从 Cloudflare Worker 安全中转站动态获取 WebRTC ICE/TURN 凭证（带内存缓存与超时自动切换）
   */
  async fetchOnlineIceServers() {
    const now = Date.now();
    if (
      Array.isArray(this._cachedIceServers) &&
      this._cachedIceServers.length > 0 &&
      this._cachedIceExpireAt &&
      now < this._cachedIceExpireAt
    ) {
      return this._cachedIceServers;
    }

    const fallbackStun = [
      { urls: 'stun:stun.relay.metered.ca:80' },
      { urls: 'stun:stun.l.google.com:19302' }
    ];

    const endpoints = this.getOnlineRelayEndpoints();
    for (const url of endpoints) {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 4200) : null;
        const res = await fetch(url, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          headers: { Accept: 'application/json' },
          signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) continue;

        const data = await res.json();
        const list = Array.isArray(data)
          ? data
          : (Array.isArray(data?.iceServers) ? data.iceServers : null);

        if (list && list.length > 0) {
          this._cachedIceServers = list;
          const ttlSec = Number(data?.ttl) > 60 ? Number(data.ttl) : 600;
          this._cachedIceExpireAt = Date.now() + ttlSec * 1000;
          return list;
        }
      } catch (_) {
        // 当前节点超时或网络受阻时自动尝试下一个中转域名
      }
    }

    return fallbackStun;
  },

  isOnlineInRoom() {
    return Boolean(this.onlineRole && this.isOnlineConnected && this.conn?.open);
  },

  prepareOnlineSession() {
    if (this.endgameEditor) this.exitEndgameEditor(false);
    if (this.replayMode) this.exitReplayMode(true);
    this.cancelPendingAIMoves?.();
    this.isBusy = false;
    this.activeAnimations = [];
    this.selectedSquare = null;
    this.clearLegalMoveIndicators();
    this.syncPiecesFromEngine();
    this.setGameMode('pvp');
  },

  exportOnlineGameState() {
    const initial = this.replaySnapshots?.[0];
    const history = this.engine.history;
    if (!initial?.board && history.length) throw new Error('缺少棋局起点');
    return {
      variant: this.engine.variantMode,
      initialBoard: encodeJieqiBoard(initial?.board || this.engine.board),
      initialTurn: initial?.turn || this.engine.turn,
      currentBoard: encodeJieqiBoard(this.engine.board),
      turn: this.engine.turn,
      moves: encodeMovesToBase64Url(history.map(entry => entry.move)),
      isCustom: Boolean(this.customEndgameSnapshot),
      gameOver: Boolean(this.gameOver),
      outcome: this.gameOver && this.replayOutcome ? {
        winnerColor: this.replayOutcome.winnerColor, title: this.replayOutcome.title
      } : null,
      endgameReason: this.gameOver ? this.endgameReasonText || null : null
    };
  },

  importOnlineGameState(state) {
    // Rebuild on a temporary engine; a failed sync never overwrites the current match.
    if (!state || !['xiangqi', 'jieqi'].includes(state.variant) ||
        ![RED, BLACK].includes(state.initialTurn) || ![RED, BLACK].includes(state.turn) ||
        typeof state.initialBoard !== 'string' || typeof state.currentBoard !== 'string' ||
        typeof state.moves !== 'string' || state.moves.length > 24000 || !/^[\w-]*$/.test(state.moves)) return false;
    const stage = Object.create(this);
    try {
      stage.engine = new XiangqiEngine();
      stage.replayMode = false;
      stage.engine.variantMode = state.variant;
      stage.engine.board = decodeJieqiBoard(state.initialBoard, stage.engine);
      if (state.variant === 'xiangqi' && stage.engine.board.some(row => row.some(p => p?.isHidden))) return false;
      stage.engine.turn = state.initialTurn;
      stage.engine.clearCapturesAndHistory();
      stage.initReplaySession(stage.engine.board, stage.engine.turn, state.isCustom ? 'endgame' : state.variant === 'jieqi' ? 'jieqi' : 'standard');
      const moves = decodeMovesFromBase64Url(state.moves);
      if (encodeMovesToBase64Url(moves) !== state.moves) return false;
      for (const move of moves) {
        const piece = stage.engine.board[move.fr]?.[move.fc];
        if (!piece || piece.color !== stage.engine.turn ||
            !stage.engine.getLegalMoves(move.fr, move.fc).some(m => m.tr === move.tr && m.tc === move.tc)) return false;
        const notation = stage.formatChineseMoveNotation(move);
        const mover = stage.engine.turn;
        const { actionTag } = stage.engine.makeMove(move);
        stage.recordReplayStep(move, notation, mover, actionTag);
      }
      if (stage.engine.turn !== state.turn || encodeJieqiBoard(stage.engine.board) !== state.currentBoard) return false;
      if (state.gameOver && [RED, BLACK, 'draw'].includes(state.outcome?.winnerColor)) {
        stage.recordReplayOutcome(state.outcome.winnerColor,
          typeof state.outcome.title === 'string' ? state.outcome.title.slice(0, 80) : '终局');
      }
    } catch (_) {
      return false;
    }

    if (this.endgameEditor) this.exitEndgameEditor(false);
    if (this.replayMode) this.exitReplayMode(false);
    this.cancelPendingAIMoves?.();
    this.isBusy = false;
    this.activeAnimations = [];
    this.selectedSquare = null;
    this.legalMovesForSelected = [];
    this.clearAllTransientVFX?.(true);
    this.clearLegalMoveIndicators();
    this.clearCheckmateVFX();
    this.clearCheckmateHighlights();
    this.hideCycleWarningBanner?.();
    this.hideIllegalMovePrompt?.();
    this.closeModalOnly();
    this.clearOnlineRequests();
    this.engine = stage.engine;
    this.variantMode = this.engine.variantMode;
    this.editorFirstTurn = state.initialTurn;
    this.customEndgameSnapshot = state.isCustom ? this.cloneBoardMatrix(stage.replaySnapshots[0].board) : null;
    this.replaySourceType = stage.replaySourceType;
    this.replayVariantMode = stage.replayVariantMode;
    this.replayInitialFEN = stage.replayInitialFEN;
    this.replaySnapshots = stage.replaySnapshots;
    this.replayMoves = stage.replayMoves;
    this.replayOutcome = stage.replayOutcome;
    this.replayStepIndex = 0;
    this.gameOver = Boolean(state.gameOver);
    this.endgameReasonText = this.gameOver
      ? (typeof state.endgameReason === 'string' && state.endgameReason.slice(0, 120) || this.replayOutcome?.title || null)
      : null;
    const move = this.engine.history.at(-1)?.move;
    this.setLastMoveMarkers?.(move?.fr, move?.fc, move?.tr, move?.tc);
    this.syncPiecesFromEngine();
    this.resetTelemetryUI?.();
    return true;
  },

  clearOnlineRequests() {
    this.pendingRematchRequest = false;
    this.pendingDrawRequest = false;
    this.pendingUndoRequest = false;
    this.incomingRematchIsPlayAgain = false;
    clearTimeout(this.rematchRequestTimeout);
    clearTimeout(this.drawRequestTimeout);
    clearTimeout(this.undoRequestTimeout);
    this.hideAllActionModals();
  },

  sendOnlineGameState(conn, type, details = {}) {
    try {
      conn.send({ type, protocol: ONLINE_GAME_PROTOCOL, ...details, state: this.exportOnlineGameState() });
      return true;
    } catch (_) {
      this.updateOnlineStatusUI('无法同步棋局，请重新连接房间', false);
      return false;
    }
  },

  hideAllActionModals() {
    ['undo-request-modal', 'draw-confirm-modal', 'resign-confirm-modal', 'draw-request-modal', 'rematch-request-modal'].forEach(id => {
      document.getElementById(id)?.classList.add('hidden');
    });
  },

  requestDraw() {
    if (!this.isOnlineInRoom() || this.gameOver || this.isBusy || this.replayMode) return;
    this.sfx.playSelect();
    this.hideAllActionModals();
    const descEl = document.getElementById('draw-confirm-desc');
    if (descEl) {
      descEl.textContent = '向对方发起求和？对方同意后本局作和。';
    }
    document.getElementById('draw-confirm-modal')?.classList.remove('hidden');
  },

  confirmSendDrawRequest(confirmed) {
    document.getElementById('draw-confirm-modal')?.classList.add('hidden');
    if (!confirmed) {
      this.sfx.playSelect();
      return;
    }
    this.sfx.playSelect();
    if (this.isOnlineInRoom() && this.conn?.open) {
      if (this.pendingDrawRequest) {
        this.showCenterCallout('求和已发送，等待回应', this.onlineRole);
        return;
      }
      this.pendingDrawRequest = true;
      this.conn.send({ type: 'draw_request' });
      this.showCenterCallout('求和已发送，等待回应', this.onlineRole);
      clearTimeout(this.drawRequestTimeout);
      this.drawRequestTimeout = setTimeout(() => {
        this.pendingDrawRequest = false;
      }, 15000);
    }
  },

  respondDrawRequest(accepted) {
    document.getElementById('draw-request-modal')?.classList.add('hidden');
    if (!this.conn?.open) return;
    this.conn.send({ type: accepted ? 'draw_accept' : 'draw_reject' });
    if (accepted) {
      this.finishGameByDraw('双方同意求和 · 握手言和');
    } else {
      this.sfx.playSelect();
      this.showCenterCallout('已拒绝求和', this.onlineRole || RED);
    }
  },

  resignOnline() {
    if (!this.isOnlineInRoom() || this.gameOver || this.isBusy || this.replayMode) return;
    this.sfx.playSelect();
    this.hideAllActionModals();
    document.getElementById('resign-confirm-modal')?.classList.remove('hidden');
  },

  confirmResignAction(confirmed) {
    document.getElementById('resign-confirm-modal')?.classList.add('hidden');
    if (!confirmed) {
      this.sfx.playSelect();
      return;
    }
    this.sfx.playSelect();
    const resigningSide = this.onlineRole || RED;
    if (this.isOnlineInRoom() && this.conn?.open) {
      this.conn.send({ type: 'resign', side: resigningSide === RED ? 'red' : 'black' });
    }
    this.finishGameByResign(resigningSide, true);
  },

  finishGameByDraw(reasonText = '双方握手言和') {
    this.pendingDrawRequest = false;
    clearTimeout(this.drawRequestTimeout);
    this.gameOver = true;
    this.endgameReasonText = '终局 · 双方和棋';
    this.isBusy = false;
    this.selectedSquare = null;
    this.clearLegalMoveIndicators();
    this.hideCycleWarningBanner();
    this.hideIllegalMovePrompt();
    this.hideAllActionModals();
    this.closeModalOnly();

    const kings = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 3; c <= 5; c++) {
        const p = this.engine.board[r][c];
        if (p && p.type === 'k') kings.push({ r, c });
      }
    }
    this.showCheckmateHighlights(kings);
    this.sfx.playVictorySeal();

    this.recordReplayOutcome?.('draw', '握手言和 · 和局');
    this.updateRestartButtonLabel();
    this.updateUI(false);
    this.showCenterCallout(`${reasonText}`, this.onlineRole || RED);
  },

  finishGameByResign(resigningSide, isSelfResign = false) {
    this.gameOver = true;
    this.isBusy = false;
    this.selectedSquare = null;
    this.clearLegalMoveIndicators();
    this.hideCycleWarningBanner();
    this.hideIllegalMovePrompt();
    this.hideAllActionModals();
    this.closeModalOnly();

    const winnerColor = resigningSide === RED ? BLACK : RED;
    const loserName = resigningSide === RED ? '红方' : '黑方';
    const winnerName = winnerColor === RED ? '红方' : '黑方';
    this.endgameReasonText = `终局 · ${loserName}认输（${winnerName}胜）`;

    const kings = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 3; c <= 5; c++) {
        const p = this.engine.board[r][c];
        if (p && p.type === 'k') kings.push({ r, c });
      }
    }
    this.showCheckmateHighlights(kings);
    this.sfx.playVictorySeal();

    const titleText = `${loserName}认输 · ${winnerName}胜`;
    this.recordReplayOutcome?.(winnerColor, titleText);
    this.updateRestartButtonLabel();
    this.updateUI(false);
    this.showCenterCallout(
      isSelfResign ? `已投子认输 · 终局展示` : `${loserName}投子认输 · ${winnerName}获胜`,
      winnerColor
    );
  },

  requestRematchOnline(isPlayAgain = false) {
    const playAgainMode = Boolean(isPlayAgain || this.gameOver);
    const actionLabel = playAgainMode ? '再来一局' : '重新对局';

    if (!this.isOnlineInRoom() || !this.conn?.open) {
      this.showCenterCallout(`待好友连入后可发起${actionLabel}`, this.onlineRole || RED);
      return;
    }
    if (this.pendingRematchRequest) {
      this.showCenterCallout(`已发起${actionLabel}，等待回应`, this.onlineRole);
      return;
    }
    this.pendingRematchRequest = true;
    this.lastRematchWasPlayAgain = playAgainMode;
    this.closeModalOnly();
    this.sfx.playSelect();
    try {
      this.conn.send({ type: 'rematch_request', isPlayAgain: playAgainMode });
      this.showCenterCallout(`已发起「${actionLabel}」，等待回应`, this.onlineRole);
      clearTimeout(this.rematchRequestTimeout);
      this.rematchRequestTimeout = setTimeout(() => {
        if (!this.pendingRematchRequest) return;
        this.pendingRematchRequest = false;
        this.showCenterCallout(`${actionLabel}申请暂无回应`, this.onlineRole);
      }, 15000);
    } catch (err) {
      this.pendingRematchRequest = false;
      this.updateOnlineStatusUI(`发送${actionLabel}申请失败，请检查连接`, false);
    }
  },

  respondRematchRequest(accepted) {
    document.getElementById('rematch-request-modal')?.classList.add('hidden');
    if (!this.conn?.open) return;
    const isPlayAgain = Boolean(this.incomingRematchIsPlayAgain || this.gameOver);
    const actionLabel = isPlayAgain ? '再来一局' : '重新对局';
    if (!this.isOnlineInRoom()) return;
    if (accepted && this.isRoomHost) {
      this.resetOnlineGameBoard();
      if (this.sendOnlineGameState(this.conn, 'sync_board', { rematch: true, isPlayAgain })) {
        this.showCenterCallout('已同意' + actionLabel + ' · 棋盘重置', this.onlineRole || RED);
      }
    } else if (accepted) {
      // The guest waits for the one authoritative new board/deal from the host.
      this.conn.send({ type: 'rematch_accept', isPlayAgain });
    } else {
      this.conn.send({ type: 'rematch_reject', isPlayAgain });
      this.sfx.playSelect();
      this.showCenterCallout(`已拒绝${actionLabel}`, this.onlineRole || RED);
    }
  },

  resetOnlineGameBoard() {
    this.clearOnlineRequests();
    this.endgameReasonText = null;
    this.closeModalOnly();

    if (this.customEndgameSnapshot) {
      this.replayEndgame(true);
    } else {
      this.restartGame();
    }
    this.setGameMode('pvp');
    this.updatePiecesOrientation();
    this.updateRestartButtonLabel();
    this.updateUI(this.engine.isInCheck(this.engine.turn));
  },

  toggleOnlineModal(force) {
    const modal = document.getElementById('online-modal');
    if (!modal) return;
    const willShow = typeof force === 'boolean' ? force : modal.classList.contains('hidden');
    modal.classList.toggle('hidden', !willShow);
    if (willShow) {
      this.toggleMoreMenu(false);
      document.getElementById('vfx-drawer')?.classList.add('hidden');
    }
  },

  renderInviteQRCode(inviteLink) {
    const section = document.getElementById('invite-qr-section');
    const target = document.getElementById('invite-qr');
    if (!section || !target) return;
    target.innerHTML = '';
    section.classList.remove('hidden');
    this.inviteLink = inviteLink;
    let rendered = false;
    if (typeof QRCode !== 'undefined') {
      try {
        new QRCode(target, { text: inviteLink, width: 160, height: 160, colorDark: '#111827', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel ? QRCode.CorrectLevel.M : undefined });
        rendered = !!target.querySelector('canvas, img');
      } catch (_) { rendered = false; }
    }
    if (!rendered) {
      target.innerHTML = '';
      const img = document.createElement('img');
      img.alt = '房间邀请二维码';
      img.width = 160; img.height = 160;
      img.style.cssText = 'width:160px;height:160px;object-fit:contain;background:#fff;margin:0 auto;display:block';
      img.referrerPolicy = 'no-referrer';
      img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=8&data=' + encodeURIComponent(inviteLink);
      img.onerror = () => {
        target.innerHTML = '<div style="max-width:260px;margin:auto;padding:10px;color:#334155;font-size:12px;line-height:1.5">二维码服务暂时不可用。请使用下方“复制邀请链接”，或复制房间号手动加入。</div>';
      };
      target.appendChild(img);
    }
  },

  copyInviteLink() {
    if (!this.inviteLink) return;
    this.copyTextSafe(this.inviteLink, '邀请链接已复制');
  },

  copyRoomCodeOnly() {
    if (!this.roomCode) return;
    this.copyTextSafe(this.roomCode, `房间号 ${this.roomCode} 已复制`);
  },

  updateOnlineStatusUI(message, connected = false) {
    this.isOnlineConnected = Boolean(connected);
    const statusText = document.getElementById('online-status-text');
    if (statusText) statusText.textContent = message;
    const dot = document.getElementById('online-status-dot');
    if (dot) dot.className = `w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 animate-ping' : 'bg-amber-500'}`;
    const label = document.getElementById('online-btn-label');
    if (label) label.textContent = connected ? '联机中' : this.onlineRole ? '房间' : '联机';
    const hasRoom = Boolean(this.onlineRole || this.peer || this.conn);
    const codeButton = document.getElementById('my-room-code');
    if (codeButton) codeButton.disabled = !this.roomCode;
    document.getElementById('btn-disconnect-p2p')?.classList.toggle('hidden', !hasRoom);
    for (const id of ['btn-create-room', 'btn-join-room']) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.disabled = hasRoom;
      button.title = hasRoom ? '请先退出当前房间' : '';
    }

    const inRoom = this.isOnlineInRoom();
    document.getElementById('btn-offer-draw')?.classList.toggle('hidden', !inRoom);
    document.getElementById('btn-resign')?.classList.toggle('hidden', !inRoom);

    this.updateRestartButtonLabel();
  },

  requestCreateOnlineRoom() {
    if (!this.canEnterRoom()) return;
    // Hosting keeps the live position, unlike joining a remote board.
    if (this.endgameEditor || this.replayMode) {
      this.confirmMatchChange('用原对局创建房间？',
        '将退出当前工坊或复盘，用原来的对局创建房间。', '创建房间',
        () => { if (this.canEnterRoom()) this.createOnlineRoom(); });
    } else this.createOnlineRoom();
  },

  canEnterRoom() {
    if (this.onlineRole || this.peer || this.conn) {
      this.showCenterCallout('请先退出当前房间', this.onlineRole || RED, '联机房间');
      return false;
    }
    if (!this.canChangeLocalMatch()) return false;
    if (typeof Peer === 'undefined') {
      this.updateOnlineStatusUI('联机组件未加载，请刷新后重试', false);
      return false;
    }
    return true;
  },

  requestLeaveOnlineRoom() {
    if (!this.onlineRole && !this.peer && !this.conn) return;
    const token = this._onlineSessionToken;
    this.confirmMatchChange('退出联机房间？', '与好友的连接将断开。当前棋盘保留，返回本地双人对局。',
      '退出房间', () => { if (token === this._onlineSessionToken) this.disconnectOnline(); });
  },

  async createOnlineRoom() {
    if (typeof Peer === 'undefined') {
      this.updateOnlineStatusUI('联机组件加载失败，请刷新页面后重试', false);
      return;
    }
    this.disconnectOnline(true);
    const sessionToken = (this._onlineSessionToken = (this._onlineSessionToken || 0) + 1);
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    this.roomCode = code;
    this.isRoomHost = true;
    this.isOnlineConnected = false;
    const selectedSide = document.querySelector('input[name="room-side"]:checked')?.value || 'red';
    this.onlineRole = selectedSide === 'black' ? BLACK : RED;
    this.prepareOnlineSession();
    const codeEl = document.getElementById('my-room-code');
    if (codeEl) codeEl.textContent = code;
    this.updateOnlineStatusUI('正在通过安全中转获取联机节点…', false);
    this.updateRestartButtonLabel();

    try {
      const iceServers = await this.fetchOnlineIceServers();
      if (this._onlineSessionToken !== sessionToken) return;
      this.updateOnlineStatusUI('正在创建房间…', false);

      this.peer = new Peer(`xq3d-room-${code}`, {
        debug: 1,
        config: { iceServers }
      });
      this.peer.on('open', () => {
        if (this._onlineSessionToken !== sessionToken) return;
        const inviteUrl = new URL(window.location.href);
        for (const key of ['replay', 'fen', 'mode']) inviteUrl.searchParams.delete(key);
        inviteUrl.searchParams.set('room', code);
        this.inviteLink = inviteUrl.toString();
        this.renderInviteQRCode(this.inviteLink);
        this.updateOnlineStatusUI(`房间 ${code} 已创建，等待好友加入`, false);
      });
      this.peer.on('connection', conn => {
        if (this._onlineSessionToken !== sessionToken || this.conn?.open) {
          conn.close();
          return;
        }
        this.conn = conn;
        this.setupPeerConnection();
      });
      this.peer.on('error', err => {
        if (this._onlineSessionToken !== sessionToken) return;
        const messages = {
          'unavailable-id': '房间号冲突，请重新创建房间',
          'peer-unavailable': '找不到该房间，请确认房间号仍有效',
          'network': '联机服务器连接失败，请检查网络或稍后重试',
          'server-error': '联机服务器暂时不可用，请稍后重试',
          'socket-error': '联机信令连接失败，可能被网络或浏览器拦截',
          'socket-closed': '联机信令连接已关闭，请重新创建房间'
        };
        this.updateOnlineStatusUI(messages[err?.type] || `创建房间失败：${err?.type || '未知错误'}`, false);
      });
    } catch (err) {
      if (this._onlineSessionToken !== sessionToken) return;
      this.updateOnlineStatusUI('创建房间失败，请刷新页面后重试', false);
    }
  },

  joinOnlineRoomFromInput() {
    return this.requestJoinOnlineRoom(document.getElementById('join-room-input')?.value);
  },

  requestJoinOnlineRoom(raw) {
    const code = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      this.showCenterCallout('请输入 6 位字母或数字房间号', RED, '加入房间');
      document.getElementById('join-room-input')?.focus();
      return;
    }
    if (!this.canEnterRoom()) return;
    const join = () => { if (this.canEnterRoom()) this.joinOnlineRoom(code); };
    if (this.hasMatchToReplace()) this.confirmMatchChange('加入房间 ' + code + '？', '连接成功后会载入房主的棋局，替换当前棋局和棋谱。', '加入房间', join);
    else join();
  },

  async joinOnlineRoom(code) {
    if (typeof Peer === 'undefined') {
      if (!this.conn && !this.peer) this.onlineRole = null;
      this.updateOnlineStatusUI('联机组件未加载，请刷新后重试', false);
      this.updateUI(this.engine.isInCheck(this.engine.turn));
      return;
    }
    this.disconnectOnline(true);
    const sessionToken = (this._onlineSessionToken = (this._onlineSessionToken || 0) + 1);
    this.roomCode = code;
    this.isRoomHost = false;
    this.isOnlineConnected = false;
    this.onlineRole = BLACK;
    this.prepareOnlineSession();
    const roomEl = document.getElementById('my-room-code');
    if (roomEl) roomEl.textContent = code;
    this.toggleOnlineModal(false);
    this.desiredSpherical.theta = Math.PI;
    this.updatePiecesOrientation();
    this.updateRestartButtonLabel();
    this.updateOnlineStatusUI(`正在通过安全中转连接房间 ${code}…`, false);

    try {
      const iceServers = await this.fetchOnlineIceServers();
      if (this._onlineSessionToken !== sessionToken) return;

      this.peer = new Peer(undefined, {
        debug: 1,
        config: { iceServers }
      });
      this.peer.on('open', () => {
        if (this._onlineSessionToken !== sessionToken) return;
        this.updateOnlineStatusUI(`正在连接房间 ${code}…`, false);
        this.conn = this.peer.connect(`xq3d-room-${code}`, { reliable: true, serialization: 'json' });
        this.setupPeerConnection();
      });
      this.peer.on('error', err => {
        if (this._onlineSessionToken !== sessionToken) return;
        const messages = {
          'peer-unavailable': '房间不存在或创建者已离线，请让好友重新创建房间',
          'network': '联机服务器连接失败，请检查网络后重试',
          'server-error': '联机服务器暂时不可用，请稍后重试',
          'socket-error': '联机信令连接失败，可能被网络或浏览器拦截',
          'socket-closed': '联机信令连接已关闭，请重新加入'
        };
        this.updateOnlineStatusUI(messages[err?.type] || `加入房间失败：${err?.type || '未知错误'}`, false);
      });
    } catch (err) {
      if (this._onlineSessionToken !== sessionToken) return;
      this.updateOnlineStatusUI('加入房间失败，请检查房间号并重试', false);
    }
  },

  setupPeerConnection() {
    const conn = this.conn;
    if (!conn) return;
    const isCurrent = () => this.conn === conn;
    const markConnected = () => {
      this.updateOnlineStatusUI('已连入房间 ' + this.roomCode + '（' + (this.onlineRole === RED ? '红方' : '黑方') + '）', true);
      this.setGameMode('pvp');
      this.updatePiecesOrientation();
      this.toggleOnlineModal(false);
      this.updateUI(this.engine.isInCheck(this.engine.turn));
    };
    let rejected = false;
    const rejectSync = notice => {
      rejected = true;
      this.clearOnlineRequests();
      this.updateOnlineStatusUI(notice, false);
      this.showCenterCallout(notice, this.onlineRole || RED);
      conn.close?.();
    };
    conn.on('open', () => {
      if (!isCurrent() || this.isOnlineInRoom()) return;
      this.updateOnlineStatusUI('已连接，正在同步棋局…', false);
      if (!this.isRoomHost) conn.send({ type: 'guest_ready', protocol: ONLINE_GAME_PROTOCOL });
    });
    conn.on('error', err => {
      if (isCurrent() && !rejected) this.updateOnlineStatusUI('连接异常：' + (err?.type || '请重新连接'), false);
    });
    conn.on('close', () => {
      if (!isCurrent() || rejected) return;
      this.clearOnlineRequests();
      this.updateOnlineStatusUI('好友连接已断开，重新连入后可继续', false);
      this.updateUI(this.engine.isInCheck(this.engine.turn));
    });
    conn.on('data', data => {
      if (!isCurrent() || rejected || !data?.type) return;
      if (data.type === 'guest_ready' && this.isRoomHost) {
        if (data.protocol !== ONLINE_GAME_PROTOCOL) {
          conn.send({ type: 'protocol_mismatch' });
          rejectSync('双方游戏版本不同，请刷新页面后重连');
          return;
        }
        if (this.sendOnlineGameState(conn, 'host_init', { hostRole: this.onlineRole === RED ? 'red' : 'black' })) markConnected();
        return;
      }
      if (data.type === 'protocol_mismatch') {
        rejectSync('双方游戏版本不同，请刷新页面后重连');
        return;
      }
      if ((data.type === 'host_init' || data.type === 'sync_board') && !this.isRoomHost) {
        if (data.protocol !== ONLINE_GAME_PROTOCOL) {
          rejectSync('双方游戏版本不同，请刷新页面后重连');
          return;
        }
        if (!this.importOnlineGameState(data.state)) {
          rejectSync('棋局同步失败，请重新连接房间');
          return;
        }
        if (data.type === 'host_init') this.onlineRole = data.hostRole === 'black' ? RED : BLACK;
        this.desiredSpherical.theta = this.onlineRole === BLACK ? Math.PI : 0;
        markConnected();
        if (data.rematch) this.showCenterCallout('双方同意' + (data.isPlayAgain ? '再来一局' : '重新对局') + ' · 棋盘重置', this.onlineRole || RED);
        return;
      }
      if (!this.isOnlineInRoom()) return;
      if (data.type === 'role_info') {
        if (!this.isRoomHost && data.role) {
          this.onlineRole = data.role === 'red' ? BLACK : RED;
        }
        this.desiredSpherical.theta = this.onlineRole === BLACK ? Math.PI : 0;
        this.updatePiecesOrientation();
        this.updateOnlineStatusUI(`已连入房间 ${this.roomCode}（${this.onlineRole === RED ? '红方' : '黑方'}）`, true);
        this.updateRestartButtonLabel();
        this.updateUI(this.engine.isInCheck(this.engine.turn));
      } else if (data.type === 'draw_request') {
        this.hideAllActionModals();
        this.sfx.playSelect();
        document.getElementById('draw-request-modal')?.classList.remove('hidden');
      } else if (data.type === 'draw_accept') {
        this.finishGameByDraw('对方同意求和 · 握手言和');
      } else if (data.type === 'draw_reject') {
        this.pendingDrawRequest = false;
        clearTimeout(this.drawRequestTimeout);
        this.showCenterCallout('对方婉拒求和', this.onlineRole || RED);
      } else if (data.type === 'resign') {
        const resignedSide = data.side === 'red' ? RED : BLACK;
        this.finishGameByResign(resignedSide, false);
      } else if (data.type === 'rematch_request' || data.type === 'online_play_again') {
        this.incomingRematchIsPlayAgain = Boolean(data.isPlayAgain || data.type === 'online_play_again' || this.gameOver);
        const titleEl = document.getElementById('rematch-modal-title');
        const descEl = document.getElementById('rematch-modal-desc');
        const acceptBtn = document.getElementById('rematch-accept-btn');
        if (this.incomingRematchIsPlayAgain) {
          if (titleEl) titleEl.textContent = '对方请求再来一局';
          if (descEl) descEl.textContent = '对方邀请再来一局并重置棋盘，是否同意？';
          if (acceptBtn) acceptBtn.textContent = '同意再来一局';
        } else {
          if (titleEl) titleEl.textContent = '对方请求重新对局';
          if (descEl) descEl.textContent = '对方申请重置棋盘重新对局，是否同意？';
          if (acceptBtn) acceptBtn.textContent = '同意重开';
        }
        this.hideAllActionModals();
        this.sfx.playSelect();
        document.getElementById('rematch-request-modal')?.classList.remove('hidden');
      } else if (data.type === 'rematch_accept' && this.isRoomHost && this.pendingRematchRequest) {
        const isPlayAgain = Boolean(data.isPlayAgain || this.lastRematchWasPlayAgain);
        this.resetOnlineGameBoard();
        if (this.sendOnlineGameState(conn, 'sync_board', { rematch: true, isPlayAgain })) {
          this.showCenterCallout('对方同意' + (isPlayAgain ? '再来一局' : '重新对局') + ' · 棋盘重置', this.onlineRole || RED);
        }
      } else if (data.type === 'rematch_reject') {
        const label = (data.isPlayAgain || this.lastRematchWasPlayAgain) ? '再来一局' : '重新对局';
        this.pendingRematchRequest = false;
        clearTimeout(this.rematchRequestTimeout);
        this.showCenterCallout(`对方拒绝了${label}`, this.onlineRole || RED);
      } else if (data.type === 'request_sync' && this.isRoomHost) {
        this.sendOnlineGameState(conn, 'sync_board');
      } else if (data.type === 'undo_request') {
        if (this.engine.history.length > 0 && !this.isBusy) {
          this.hideAllActionModals();
          this.sfx.playSelect();
          document.getElementById('undo-request-modal')?.classList.remove('hidden');
        } else if (this.conn?.open) {
          this.conn.send({ type: 'undo_reject', reason: '当前无法悔棋' });
        }
      } else if (data.type === 'undo_accept') {
        this.pendingUndoRequest = false;
        clearTimeout(this.undoRequestTimeout);
        this.undoMove(true);
        this.showCenterCallout('对方已同意悔棋', this.onlineRole || RED);
      } else if (data.type === 'undo_reject') {
        this.pendingUndoRequest = false;
        clearTimeout(this.undoRequestTimeout);
        this.showCenterCallout('对方拒绝悔棋', this.onlineRole || RED);
        this.updateUI(this.engine.isInCheck(this.engine.turn));
      } else if (data.type === 'move' && data.move) {
        const { fr, fc, tr, tc } = data.move;
        const inBounds = (r, c) => Number.isInteger(r) && Number.isInteger(c) && this.engine.inBounds(r, c);
        const mover = inBounds(fr, fc) && this.engine.board[fr][fc];
        const expectedReveal = mover?.isHidden ? mover.realType : null;
        if (this.gameOver || !mover || mover.color === this.onlineRole || mover.color !== this.engine.turn ||
            (data.revealedType ?? null) !== expectedReveal || !inBounds(tr, tc) ||
            !this.engine.getLegalMoves(fr, fc).some(m => m.tr === tr && m.tc === tc)) {
          if (this.isRoomHost) this.sendOnlineGameState(conn, 'sync_board');
          else conn.send({ type: 'request_sync' });
          return;
        }
        this.executeMoveAnimated(data.move, null, true);
      }
    });
  },

  disconnectOnline(silent = false) {
    this._onlineSessionToken = (this._onlineSessionToken || 0) + 1;
    try { this.conn?.close(); } catch (_) { }
    try { this.peer?.destroy(); } catch (_) { }
    this.conn = null;
    this.peer = null;
    this.onlineRole = null;
    this.isRoomHost = false;
    this.isOnlineConnected = false;
    this.roomCode = null;
    this.inviteLink = null;
    const roomCode = document.getElementById('my-room-code');
    if (roomCode) roomCode.textContent = '------';
    document.getElementById('invite-qr-section')?.classList.add('hidden');
    this.clearOnlineRequests();
    document.getElementById('btn-offer-draw')?.classList.add('hidden');
    document.getElementById('btn-resign')?.classList.add('hidden');
    if (!silent) {
      this.desiredSpherical.theta = 0;
      this.updateOnlineStatusUI('已断开联机', false);
      this.updateRestartButtonLabel();
      this.updateUI(this.engine.isInCheck(this.engine.turn));
    }
  }
});
