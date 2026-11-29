(function exposeUiI18n(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  root.NetflixSubtitleUiI18n = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createUiI18n() {
  "use strict";

  const DEFAULT_UI_LANGUAGE = "en";
  const UI_LANGUAGE_TAGS = Object.freeze({
    "zh-hans": "zh-CN",
    "zh-hant": "zh-TW",
    en: "en"
  });

  const messages = Object.freeze({
    "zh-hans": Object.freeze({
      documentTitle: "Netflix Subtitle Filter",
      headerTitle: "Netflix Subtitle Filter",
      headerSubtitle: "按字幕条件筛选并标注影片",
      statusSettingsLoading: "正在读取当前设置…",
      uiLanguage: "界面语言",
      uiLanguageHint: "用于设置弹窗、筛选状态和影片语言标签",
      hideHomeBillboard: "关闭浏览页顶部推荐影片",
      hideHomeBillboardHint: "适用于首页、电影、节目等页面；停止并卸载顶部预告，关闭此开关后刷新可恢复预告",
      homeBillboardHidden: "已关闭顶部推荐并卸载预告",
      homeBillboardShown: "已显示顶部推荐，刷新页面可重新加载预告",
      autoFilter: "自动筛选",
      autoFilterHint: "切换后立即生效；适用于首页、电影、节目、最新、片单和搜索",
      howTo: "怎么用",
      howStep1: "① 选择一个快捷条件或在下方自定义",
      howStep2: "② 点击红色的“保存并立即筛选”",
      howStep3: "以后打开 Netflix 会自动使用，不必重复点击",
      chooseConditions: "选择字幕条件",
      presets: "快捷选择",
      presetAria: "快捷字幕条件",
      presetChinese: "有中文即可",
      presetChineseEnglish: "中文 + 英文",
      presetSimplifiedEnglish: "简中 + 英文",
      presetTraditionalEnglish: "繁中 + 英文",
      presetChineseThai: "中文 + 泰文",
      logicAria: "条件组合规则",
      sameBoxLabel: "同一个框：",
      sameBoxText: "有任意一种即可",
      differentBoxLabel: "不同框：",
      differentBoxText: "每个框都必须满足",
      addGroup: "＋ 增加一个“还必须包含”的条件",
      unsupportedModeLabel: "隐藏不符合字幕条件的影片",
      unsupportedModeHint: "关闭后保留并标红已确认不符合项；资料未知影片不标红",
      saveApply: "保存并立即筛选",
      saving: "正在保存并读取…",
      manualRefresh: "结果不对？清除全部缓存并重新读取",
      latestRefresh: "新片字幕复查",
      latestRefreshHint: "未确认字幕的新片会保留。浏览这些新片时，距上次检查满 1 小时可再次核对。",
      alwaysOn: "自动",
      cacheHint: "平时最多沿用 24 小时的字幕目录。需要立即核对时，可点击上方按钮清除缓存并重新读取。",
      translationSetup: "第二字幕",
      translationHowTo: "扩展将片名和原字幕分批发送给 OpenAI，按 API 用量计费。优先翻译当前播放位置，每批译好后即可在对应时间显示。",
      translationSource: "AI 翻译来源",
      translationOriginal: "原始语言（自动）",
      translationCurrent: "Netflix 当前字幕",
      translationTarget: "第二字幕语言",
      translationStart: "开始整轨 AI 翻译",
      translationStop: "关闭第二字幕",
      translationChooseTarget: "请选择字幕语言。",
      translationOfficialGroup: "本片 Netflix 官方字幕",
      translationAIGroup: "AI 翻译目标",
      translationLoadOfficial: "加载 Netflix 官方字幕",
      translationOfficialFree: "此字幕由 Netflix 提供，无需 API 密钥。",
      translationOfficialLoaded: "已加载 Netflix 官方字幕。",
      translationCheckingTracks: "正在读取本片的 Netflix 官方字幕列表…",
      translationInactive: "可开始翻译所选字幕轨。",
      translationNeedKey: "请先保存 OpenAI API 密钥。",
      translationWaiting: "正在等待原字幕。",
      translationFinding: "正在查找所选字幕轨…",
      translationNoSource: "无法读取所选原字幕。可在 Netflix 中选择可用字幕，再使用“Netflix 当前字幕”。",
      translationWholeUnavailable: "暂时无法读取整条字幕。请核对 Netflix 原字幕后重试。",
      translationComplete: "整条字幕已翻译。",
      translationBuffered: "播放器目前提供的字幕均已翻译。",
      translationBusy: "其他翻译请求正在进行，请稍后重试。",
      translationBatches: "已翻译 {done} / {total} 条字幕，{count} 批处理中。",
      translationProgress: "已翻译 {done} / {total} 条字幕。",
      translationAuth: "OpenAI 拒绝了密钥。请更换密钥后重试。",
      translationRateLimit: "已达到 OpenAI 的用量或速率限制。请检查 API 额度或稍后重试。",
      translationNetworkError: "无法连接 OpenAI，请稍后重试。",
      translationFailed: "暂时无法翻译这段字幕。",
      translationTitleChanged: "播放的影片已切换。请在当前影片重新打开弹窗。",
      translationPreferencesFailed: "无法保存翻译选项，请重试。",
      translationNoFile: "播放器尚未提供可读取的字幕文件。",
      translationNeedDialogue: "请播放到出现原字幕的位置，再读取整轨字幕。",
      translationFileFetch: "未能读取播放器提供的字幕文件。请重试。",
      translationFileInvalid: "无法解析此字幕文件。可选择另一条字幕轨。",
      translationRestoreFailed: "Netflix 未能恢复主字幕，请在播放器的字幕菜单重新选择。",
      translationImageSource: "该原字幕只有图片。请选择含文字的原字幕进行 AI 翻译。",
      translationTrackChanged: "Netflix 的字幕轨已切换。请核对原字幕后重新开始。",
      translationFileMismatch: "无法确认文件属于所选字幕轨。请核对 Netflix 的原字幕后重试。",
      translationInvalidOptions: "翻译选项无效，请重新选择。",
      translationKeyLabel: "你的 OpenAI API 密钥",
      translationKeySave: "保存密钥",
      translationKeyClear: "清除密钥",
      translationKeyHint: "密钥仅在本次浏览器会话中保留。重启 Chrome 或重新加载扩展后会清除。",
      translationKeySaved: "本次会话已保存密钥。",
      translationKeyEmpty: "尚未保存密钥。",
      translationKeyCleared: "密钥已清除。",
      translationKeyInvalid: "请输入自己的 OpenAI API 密钥。",
      translationPermissionDenied: "需允许扩展连接 api.openai.com。再次点击“保存密钥”可授权。",
      translationKeyStorageError: "无法访问会话密钥，请重新打开弹窗后重试。",
      playerSummary: "播放时导入本地字幕",
      optionalFeature: "可选功能",
      playerIntro: "导入 SRT、VTT、ASS/SSA。中文字形会影响本地字幕编码判断及下方备用官方目录，不会改变上面的卡片筛选条件。",
      localLanguageAria: "本地字幕首选中文字形",
      traditionalChinese: "繁體中文",
      big5Hint: "Big5 自动判断优先",
      simplifiedChinese: "简体中文",
      gb18030Hint: "GB18030 自动判断优先",
      floatingButton: "播放页悬浮字幕按钮",
      floatingButtonHint: "在播放页面显示导入入口",
      openPlayerPanel: "打开播放页字幕面板",
      openOfficialCatalog: "备用：按所选中文字形打开官方字幕目录",
      stateLoading: "读取中",
      statePending: "待保存",
      stateOn: "已开启",
      stateOff: "已关闭",
      draftChanged: "字幕条件已修改。点击红色的“保存并立即筛选”后生效。",
      groupNeedsLanguage: "每个条件组至少需要一种语言；请先添加新语言。",
      removeLanguage: "移除{language}",
      firstGroupTitle: "满足以下任意一种字幕",
      nextGroupTitle: "还必须满足以下任意一种",
      delete: "删除",
      addLanguageAria: "为条件组 {number} 添加语言",
      chooseLanguage: "再选择一种字幕语言…",
      addToGroup: "加入此框",
      chooseLanguageFirst: "请先选择一种字幕语言。",
      andDivider: "并且还要",
      orWord: " 或 ",
      andWord: " 且 ",
      savingStatus: "正在保存设置并读取 Netflix 字幕资料…",
      savedOpenNetflix: "设置已保存：{expression}。打开 Netflix 浏览页后会自动筛选。",
      filterDisabled: "自动筛选已关闭，所有 Netflix 浏览页会恢复影片卡片。",
      savedEnterBrowse: "设置已保存：{expression}。进入 Netflix 浏览页即可查看。",
      savedFiltering: "设置已保存：{expression}。当前页面正在筛选。",
      maxLanguages: "已经达到可用语言上限。",
      saveFailed: "保存筛选条件失败，请重试。",
      settingsLoadFailed: "无法读取已保存的设置。请关闭弹窗后重试；为避免覆盖原设置，当前控件已锁定。",
      toggleFailed: "切换自动筛选失败，请重试。",
      refreshing: "正在清除缓存并重新读取字幕目录…",
      cacheClearedOpen: "缓存已清除。打开任一 Netflix 浏览页后会自动重新读取。",
      refreshFailed: "刷新失败。",
      cacheClearedEnable: "缓存已清除；开启自动筛选后会重新读取。",
      cacheClearedEnter: "缓存已清除。进入任一 Netflix 浏览页后会自动重新读取。",
      refreshStarted: "已开始重新读取；进度会显示在当前 Netflix 页面右下角。",
      refreshUnavailable: "无法刷新字幕目录，请先刷新 Netflix 页面。",
      encodingPriority: "本地字幕编码优先设为{language}",
      floatingShown: "已显示播放页字幕按钮",
      floatingHidden: "已隐藏播放页字幕按钮",
      openWatchFirst: "请先在 Netflix 播放页使用此功能。",
      refreshWatchFirst: "请刷新 Netflix 播放页后再试。",
      officialCatalogFailed: "无法打开 Netflix 官方字幕目录。",
      filterEnabledInitial: "自动筛选已开启；进入支持的 Netflix 浏览页后会自动应用。",
      filterDisabledInitial: "自动筛选已关闭。开启后会在所有支持的 Netflix 浏览页自动应用。",
      uiLanguageSaved: "界面语言已更新。",
      filterStatusLoading: "正在读取 Netflix 字幕资料…",
      filterStatusReady: "字幕筛选：显示 {matched} / {total} 部影片",
      filterStatusReadyMarked: "字幕筛选：匹配 {matched} · 标红 {marked} 部不符合影片",
      filterStatusPartial: "字幕筛选：匹配 {matched} · 暂时保留 {unknown} 部未知影片",
      filterStatusPartialMarked: "字幕筛选：匹配 {matched} · 标红 {marked} · 暂时保留 {unknown} 部未知影片",
      filterStatusError: "暂时无法读取 Netflix 字幕资料，未知影片保持显示；切换页面或手动更新可重试",
      filterStatusRetrying: "字幕资料暂时不完整，未知影片保持显示；{seconds} 秒后重试（{attempt}/{max}）",
      pageNoIdentity: "字幕筛选：无法安全确认此页影片编号，已保留全部影片",
      pageLoadingCatalogs: "正在读取字幕目录 {ready} / {total}",
      pageLoadingLanguage: "正在读取{language}字幕目录 · {count} 部",
      pageConfirmedSubtitles: "已确认字幕：{languages}",
      pageUnsupportedBadge: "不符合所选字幕",
      pageUnsupportedBadgeTitle: "已确认不符合所选字幕条件",
      pageCachedSuffix: " · 已使用缓存"
    }),
    "zh-hant": Object.freeze({
      documentTitle: "Netflix Subtitle Filter",
      headerTitle: "Netflix Subtitle Filter",
      headerSubtitle: "依字幕條件篩選並標示影片",
      statusSettingsLoading: "正在讀取目前設定…",
      uiLanguage: "介面語言",
      uiLanguageHint: "用於設定彈窗、篩選狀態和影片語言標籤",
      hideHomeBillboard: "關閉瀏覽頁頂部推薦影片",
      hideHomeBillboardHint: "適用於首頁、電影、節目等頁面；停止並卸載頂部預告，關閉此開關後重新整理可恢復預告",
      homeBillboardHidden: "已關閉頂部推薦並卸載預告",
      homeBillboardShown: "已顯示頂部推薦，重新整理頁面可重新載入預告",
      autoFilter: "自動篩選",
      autoFilterHint: "切換後立即生效；適用於首頁、電影、節目、最新、片單和搜尋",
      howTo: "怎麼用",
      howStep1: "① 選擇一個快速條件或在下方自訂",
      howStep2: "② 點擊紅色的「儲存並立即篩選」",
      howStep3: "以後開啟 Netflix 會自動使用，不必重複點擊",
      chooseConditions: "選擇字幕條件",
      presets: "快速選擇",
      presetAria: "快速字幕條件",
      presetChinese: "有中文即可",
      presetChineseEnglish: "中文 + 英文",
      presetSimplifiedEnglish: "簡中 + 英文",
      presetTraditionalEnglish: "繁中 + 英文",
      presetChineseThai: "中文 + 泰文",
      logicAria: "條件組合規則",
      sameBoxLabel: "同一個框：",
      sameBoxText: "有任意一種即可",
      differentBoxLabel: "不同框：",
      differentBoxText: "每個框都必須滿足",
      addGroup: "＋ 增加一個「還必須包含」的條件",
      unsupportedModeLabel: "隱藏不符合字幕條件的影片",
      unsupportedModeHint: "關閉後保留並標紅已確認不符合項；資料未知影片不標紅",
      saveApply: "儲存並立即篩選",
      saving: "正在儲存並讀取…",
      manualRefresh: "結果不對？清除全部快取並重新讀取",
      latestRefresh: "新片字幕複查",
      latestRefreshHint: "字幕尚未確認的新片會保留。瀏覽這些新片時，距上次檢查滿 1 小時可再次核對。",
      alwaysOn: "自動",
      cacheHint: "平時最多沿用 24 小時的字幕目錄。需要立即核對時，可點選上方按鈕清除快取並重新讀取。",
      translationSetup: "第二字幕",
      translationHowTo: "擴充功能會將片名和原字幕分批傳送給 OpenAI，依 API 用量計費。優先翻譯目前播放位置，每批譯好後即可在對應時間顯示。",
      translationSource: "AI 翻譯來源",
      translationOriginal: "原始語言（自動）",
      translationCurrent: "Netflix 目前的字幕",
      translationTarget: "第二字幕語言",
      translationStart: "開始整軌 AI 翻譯",
      translationStop: "關閉第二字幕",
      translationChooseTarget: "請選擇字幕語言。",
      translationOfficialGroup: "本片 Netflix 官方字幕",
      translationAIGroup: "AI 翻譯目標",
      translationLoadOfficial: "載入 Netflix 官方字幕",
      translationOfficialFree: "此字幕由 Netflix 提供，無需 API 金鑰。",
      translationOfficialLoaded: "已載入 Netflix 官方字幕。",
      translationCheckingTracks: "正在讀取本片的 Netflix 官方字幕清單…",
      translationInactive: "可開始翻譯所選字幕軌。",
      translationNeedKey: "請先儲存 OpenAI API 金鑰。",
      translationWaiting: "正在等候原字幕。",
      translationFinding: "正在尋找所選字幕軌…",
      translationNoSource: "無法讀取所選原字幕。可在 Netflix 中選擇可用字幕，再使用「Netflix 目前的字幕」。",
      translationWholeUnavailable: "暫時無法讀取整條字幕。請確認 Netflix 原字幕後再試。",
      translationComplete: "整條字幕已翻譯。",
      translationBuffered: "播放器目前提供的字幕均已翻譯。",
      translationBusy: "其他翻譯請求正在進行，請稍後再試。",
      translationBatches: "已翻譯 {done} / {total} 條字幕，{count} 批處理中。",
      translationProgress: "已翻譯 {done} / {total} 條字幕。",
      translationAuth: "OpenAI 拒絕了金鑰。請更換金鑰後再試。",
      translationRateLimit: "已達到 OpenAI 的用量或速率限制。請檢查 API 額度或稍後再試。",
      translationNetworkError: "無法連線至 OpenAI，請稍後再試。",
      translationFailed: "暫時無法翻譯這段字幕。",
      translationTitleChanged: "播放的影片已切換。請在目前影片重新開啟彈出視窗。",
      translationPreferencesFailed: "無法儲存翻譯選項，請再試一次。",
      translationNoFile: "播放器尚未提供可讀取的字幕檔。",
      translationNeedDialogue: "請播放到出現原字幕的位置，再讀取整軌字幕。",
      translationFileFetch: "未能讀取播放器提供的字幕檔。請再試一次。",
      translationFileInvalid: "無法解析此字幕檔。可選擇另一條字幕軌。",
      translationRestoreFailed: "Netflix 未能恢復主字幕，請在播放器的字幕選單重新選擇。",
      translationImageSource: "此原字幕只有圖片。請選擇含文字的原字幕進行 AI 翻譯。",
      translationTrackChanged: "Netflix 的字幕軌已切換。請確認原字幕後重新開始。",
      translationFileMismatch: "無法確認檔案屬於所選字幕軌。請確認 Netflix 的原字幕後再試。",
      translationInvalidOptions: "翻譯選項無效，請重新選擇。",
      translationKeyLabel: "你的 OpenAI API 金鑰",
      translationKeySave: "儲存金鑰",
      translationKeyClear: "清除金鑰",
      translationKeyHint: "金鑰只在本次瀏覽器工作階段保留。重新啟動 Chrome 或重新載入擴充功能後會清除。",
      translationKeySaved: "本次工作階段已儲存金鑰。",
      translationKeyEmpty: "尚未儲存金鑰。",
      translationKeyCleared: "金鑰已清除。",
      translationKeyInvalid: "請輸入自己的 OpenAI API 金鑰。",
      translationPermissionDenied: "需要允許擴充功能連線至 api.openai.com。再按一次「儲存金鑰」即可授權。",
      translationKeyStorageError: "無法存取工作階段金鑰，請重新開啟彈出視窗後再試。",
      playerSummary: "播放時匯入本機字幕",
      optionalFeature: "選用功能",
      playerIntro: "匯入 SRT、VTT、ASS/SSA。中文字形會影響本機字幕編碼判斷及下方備用官方目錄，不會改變上面的卡片篩選條件。",
      localLanguageAria: "本機字幕偏好中文字形",
      traditionalChinese: "繁體中文",
      big5Hint: "優先判斷 Big5",
      simplifiedChinese: "簡體中文",
      gb18030Hint: "優先判斷 GB18030",
      floatingButton: "播放頁浮動字幕按鈕",
      floatingButtonHint: "在播放頁面顯示匯入入口",
      openPlayerPanel: "開啟播放頁字幕面板",
      openOfficialCatalog: "備用：按所選中文字形開啟官方字幕目錄",
      stateLoading: "讀取中",
      statePending: "待儲存",
      stateOn: "已開啟",
      stateOff: "已關閉",
      draftChanged: "字幕條件已修改。點擊紅色的「儲存並立即篩選」後生效。",
      groupNeedsLanguage: "每個條件組至少需要一種語言；請先加入新語言。",
      removeLanguage: "移除{language}",
      firstGroupTitle: "符合以下任意一種字幕",
      nextGroupTitle: "還必須符合以下任意一種",
      delete: "刪除",
      addLanguageAria: "為條件組 {number} 加入語言",
      chooseLanguage: "再選擇一種字幕語言…",
      addToGroup: "加入此框",
      chooseLanguageFirst: "請先選擇一種字幕語言。",
      andDivider: "並且還要",
      orWord: " 或 ",
      andWord: " 且 ",
      savingStatus: "正在儲存設定並讀取 Netflix 字幕資料…",
      savedOpenNetflix: "設定已儲存：{expression}。開啟 Netflix 瀏覽頁後會自動篩選。",
      filterDisabled: "自動篩選已關閉，所有 Netflix 瀏覽頁會恢復影片卡片。",
      savedEnterBrowse: "設定已儲存：{expression}。進入 Netflix 瀏覽頁即可查看。",
      savedFiltering: "設定已儲存：{expression}。目前頁面正在篩選。",
      maxLanguages: "已達可用語言上限。",
      saveFailed: "儲存篩選條件失敗，請重試。",
      settingsLoadFailed: "無法讀取已儲存的設定。請關閉彈窗後重試；為避免覆蓋原設定，目前控制項已鎖定。",
      toggleFailed: "切換自動篩選失敗，請重試。",
      refreshing: "正在清除快取並重新讀取字幕目錄…",
      cacheClearedOpen: "快取已清除。開啟任一 Netflix 瀏覽頁後會自動重新讀取。",
      refreshFailed: "更新失敗。",
      cacheClearedEnable: "快取已清除；開啟自動篩選後會重新讀取。",
      cacheClearedEnter: "快取已清除。進入任一 Netflix 瀏覽頁後會自動重新讀取。",
      refreshStarted: "已開始重新讀取；進度會顯示在目前 Netflix 頁面右下角。",
      refreshUnavailable: "無法更新字幕目錄，請先重新整理 Netflix 頁面。",
      encodingPriority: "本機字幕編碼優先設為{language}",
      floatingShown: "已顯示播放頁字幕按鈕",
      floatingHidden: "已隱藏播放頁字幕按鈕",
      openWatchFirst: "請先在 Netflix 播放頁使用此功能。",
      refreshWatchFirst: "請重新整理 Netflix 播放頁後再試。",
      officialCatalogFailed: "無法開啟 Netflix 官方字幕目錄。",
      filterEnabledInitial: "自動篩選已開啟；進入支援的 Netflix 瀏覽頁後會自動套用。",
      filterDisabledInitial: "自動篩選已關閉。開啟後會在所有支援的 Netflix 瀏覽頁自動套用。",
      uiLanguageSaved: "介面語言已更新。",
      filterStatusLoading: "正在讀取 Netflix 字幕資料…",
      filterStatusReady: "字幕篩選：顯示 {matched} / {total} 部影片",
      filterStatusReadyMarked: "字幕篩選：符合 {matched} · 標紅 {marked} 部不符合影片",
      filterStatusPartial: "字幕篩選：符合 {matched} · 暫時保留 {unknown} 部未知影片",
      filterStatusPartialMarked: "字幕篩選：符合 {matched} · 標紅 {marked} · 暫時保留 {unknown} 部未知影片",
      filterStatusError: "暫時無法讀取 Netflix 字幕資料，未知影片會保持顯示；切換頁面或手動更新可重試",
      filterStatusRetrying: "字幕資料暫時不完整，未知影片會保持顯示；{seconds} 秒後重試（{attempt}/{max}）",
      pageNoIdentity: "字幕篩選：無法安全確認此頁影片編號，已保留全部影片",
      pageLoadingCatalogs: "正在讀取字幕目錄 {ready} / {total}",
      pageLoadingLanguage: "正在讀取{language}字幕目錄 · {count} 部",
      pageConfirmedSubtitles: "已確認字幕：{languages}",
      pageUnsupportedBadge: "不符合所選字幕",
      pageUnsupportedBadgeTitle: "已確認不符合所選字幕條件",
      pageCachedSuffix: " · 已使用快取"
    }),
    en: Object.freeze({
      documentTitle: "Netflix Subtitle Filter",
      headerTitle: "Netflix Subtitle Filter",
      headerSubtitle: "Filter and label titles by subtitle rules",
      statusSettingsLoading: "Loading settings…",
      uiLanguage: "Interface language",
      uiLanguageHint: "Used for settings, filter status, and language badges",
      hideHomeBillboard: "Disable featured titles on browsing pages",
      hideHomeBillboardHint: "Stops and unloads banner previews on Home, Movies, TV Shows and other browsing pages. Refresh after turning off to restore previews.",
      homeBillboardHidden: "Featured banners disabled and previews unloaded",
      homeBillboardShown: "Featured banners shown; refresh to reload previews",
      autoFilter: "Automatic filtering",
      autoFilterHint: "Applies immediately on Home, Movies, TV Shows, New & Popular, My List, and Search",
      howTo: "How to use",
      howStep1: "1. Choose a preset or customize the groups below",
      howStep2: "2. Click the red “Save and filter now” button",
      howStep3: "Netflix will use the saved rule automatically next time",
      chooseConditions: "Choose subtitle rules",
      presets: "Presets",
      presetAria: "Subtitle rule presets",
      presetChinese: "Any Chinese",
      presetChineseEnglish: "Chinese + English",
      presetSimplifiedEnglish: "Simplified + English",
      presetTraditionalEnglish: "Traditional + English",
      presetChineseThai: "Chinese + Thai",
      logicAria: "Rule combination logic",
      sameBoxLabel: "Inside one box:",
      sameBoxText: "any one language is enough",
      differentBoxLabel: "Between boxes:",
      differentBoxText: "every box must match",
      addGroup: "+ Add another required group",
      unsupportedModeLabel: "Hide titles that do not meet the subtitle rule",
      unsupportedModeHint: "When off, keep and mark confirmed non-matches in red; unknown titles remain unmarked",
      saveApply: "Save and filter now",
      saving: "Saving and loading…",
      manualRefresh: "Wrong results? Clear all cache and reload",
      latestRefresh: "New-release subtitle check",
      latestRefreshHint: "Unconfirmed new releases stay visible. While you browse them, catalogs can be checked again after an hour.",
      alwaysOn: "Auto",
      cacheHint: "Catalogs are normally reused for up to 24 hours. Use the refresh button above to check the selected languages now.",
      translationSetup: "Second subtitles",
      translationHowTo: "Translation sends the title and source subtitles to OpenAI in batches and uses your API credit. Your current position takes priority. Each translated batch appears at its original timestamps.",
      translationSource: "Translate from",
      translationOriginal: "Original language (automatic)",
      translationCurrent: "Current Netflix subtitles",
      translationTarget: "Second subtitle language",
      translationStart: "Start AI translation",
      translationStop: "Turn off",
      translationChooseTarget: "Choose a subtitle language.",
      translationOfficialGroup: "Netflix subtitles for this title",
      translationAIGroup: "AI translation targets",
      translationLoadOfficial: "Load Netflix subtitles",
      translationOfficialFree: "Netflix provides this track. No API key is needed.",
      translationOfficialLoaded: "Netflix subtitles are loaded.",
      translationCheckingTracks: "Checking which Netflix subtitles this title offers…",
      translationInactive: "Ready to translate the selected track.",
      translationNeedKey: "Save your OpenAI API key to start.",
      translationWaiting: "Waiting for source subtitles.",
      translationFinding: "Finding the selected subtitle track…",
      translationNoSource: "Could not read the selected source. Choose subtitles in Netflix, then use Current Netflix subtitles.",
      translationWholeUnavailable: "The full track is unavailable. Check the selected subtitles in Netflix and try again.",
      translationComplete: "The subtitle track has been translated.",
      translationBuffered: "All subtitles available so far have been translated.",
      translationBusy: "Other translation requests are running. Try again shortly.",
      translationBatches: "Translated {done} of {total} cues. Active batches: {count}.",
      translationProgress: "Translated {done} of {total} cues.",
      translationAuth: "OpenAI rejected the key. Save a new key and try again.",
      translationRateLimit: "OpenAI reported a usage or rate limit. Check your API credit or try again later.",
      translationNetworkError: "Could not reach OpenAI. Try again later.",
      translationFailed: "Could not translate these subtitles.",
      translationTitleChanged: "The title changed. Reopen the popup on the title you want to translate.",
      translationPreferencesFailed: "Could not save the translation settings. Try again.",
      translationNoFile: "The player has not supplied a readable subtitle file yet.",
      translationNeedDialogue: "Play until a source subtitle appears so the track can be identified.",
      translationFileFetch: "Could not load the subtitle file. Try again.",
      translationFileInvalid: "Could not read this subtitle format. Choose another track.",
      translationRestoreFailed: "Select your primary subtitle again in the Netflix player. The player could not restore it automatically.",
      translationImageSource: "This source contains images. Choose a text subtitle track for AI translation.",
      translationTrackChanged: "The selected Netflix track changed. Check the source and start again.",
      translationFileMismatch: "Could not verify that the file belongs to the selected track. Check the source subtitles in Netflix and try again.",
      translationInvalidOptions: "Please select valid translation options.",
      translationKeyLabel: "Your OpenAI API key",
      translationKeySave: "Save key",
      translationKeyClear: "Clear key",
      translationKeyHint: "The key is kept for this browser session and cleared when Chrome restarts or the extension reloads.",
      translationKeySaved: "Key saved for this session.",
      translationKeyEmpty: "No key saved.",
      translationKeyCleared: "Key cleared.",
      translationKeyInvalid: "Enter your OpenAI API key.",
      translationPermissionDenied: "Allow access to api.openai.com to translate subtitles. Choose Save key again to grant access.",
      translationKeyStorageError: "Could not access the session key. Reopen the popup and try again.",
      playerSummary: "Import local subtitles during playback",
      optionalFeature: "Optional",
      playerIntro: "Import SRT, VTT, ASS, or SSA. The Chinese preference affects local subtitle encoding detection and the fallback official catalog, not card filtering above.",
      localLanguageAria: "Preferred Chinese script for local subtitles",
      traditionalChinese: "Traditional Chinese",
      big5Hint: "Prioritize Big5 during auto detection",
      simplifiedChinese: "Simplified Chinese",
      gb18030Hint: "Prioritize GB18030 during auto detection",
      floatingButton: "Floating subtitle button on player",
      floatingButtonHint: "Shows the local-subtitle entry point while playing",
      openPlayerPanel: "Open subtitle panel on player",
      openOfficialCatalog: "Fallback: open the official subtitle catalog",
      stateLoading: "Loading",
      statePending: "Unsaved",
      stateOn: "On",
      stateOff: "Off",
      draftChanged: "Subtitle rules changed. Click “Save and filter now” to apply them.",
      groupNeedsLanguage: "Each group needs at least one language. Add another language first.",
      removeLanguage: "Remove {language}",
      firstGroupTitle: "Match any subtitle in this group",
      nextGroupTitle: "Also match any subtitle in this group",
      delete: "Delete",
      addLanguageAria: "Add a language to group {number}",
      chooseLanguage: "Choose another subtitle language…",
      addToGroup: "Add to group",
      chooseLanguageFirst: "Choose a subtitle language first.",
      andDivider: "AND",
      orWord: " OR ",
      andWord: " AND ",
      savingStatus: "Saving settings and loading Netflix subtitle data…",
      savedOpenNetflix: "Saved: {expression}. It will filter automatically when you open Netflix.",
      filterDisabled: "Automatic filtering is off. All browsing-page cards will be restored.",
      savedEnterBrowse: "Saved: {expression}. Open a Netflix browsing page to see the result.",
      savedFiltering: "Saved: {expression}. The current page is being filtered.",
      maxLanguages: "The language limit has been reached.",
      saveFailed: "Could not save the filter. Please try again.",
      settingsLoadFailed: "Saved settings could not be read. Close and reopen this popup to retry; controls are locked to avoid overwriting them.",
      toggleFailed: "Could not change automatic filtering. Please try again.",
      refreshing: "Clearing cache and reloading subtitle catalogs…",
      cacheClearedOpen: "Cache cleared. Data will reload when you open a Netflix browsing page.",
      refreshFailed: "Refresh failed.",
      cacheClearedEnable: "Cache cleared. Data will reload after automatic filtering is enabled.",
      cacheClearedEnter: "Cache cleared. Data will reload on the next Netflix browsing page.",
      refreshStarted: "Reload started. Progress appears at the bottom-right of the current Netflix page.",
      refreshUnavailable: "Could not refresh subtitle data. Refresh the Netflix page and try again.",
      encodingPriority: "Local subtitle encoding preference set to {language}",
      floatingShown: "Player subtitle button is visible",
      floatingHidden: "Player subtitle button is hidden",
      openWatchFirst: "Open a Netflix playback page first.",
      refreshWatchFirst: "Refresh the Netflix playback page and try again.",
      officialCatalogFailed: "Could not open the official Netflix subtitle catalog.",
      filterEnabledInitial: "Automatic filtering is on and will apply on supported Netflix browsing pages.",
      filterDisabledInitial: "Automatic filtering is off. Turn it on to apply it on supported browsing pages.",
      uiLanguageSaved: "Interface language updated.",
      filterStatusLoading: "Loading Netflix subtitle data…",
      filterStatusReady: "Subtitle filter: showing {matched} of {total} titles",
      filterStatusReadyMarked: "Subtitle filter: {matched} matches · {marked} non-matches marked",
      filterStatusPartial: "Subtitle filter: {matched} matches · keeping {unknown} unknown titles",
      filterStatusPartialMarked: "Subtitle filter: {matched} matches · {marked} marked · keeping {unknown} unknown titles",
      filterStatusError: "Subtitle data is temporarily unavailable; unknown titles remain visible. Navigate or update manually to retry",
      filterStatusRetrying: "Subtitle data is incomplete; unknown titles remain visible. Retrying in {seconds}s ({attempt}/{max})",
      pageNoIdentity: "Subtitle filter: title IDs could not be verified safely; all titles remain visible",
      pageLoadingCatalogs: "Loading subtitle catalogs {ready} / {total}",
      pageLoadingLanguage: "Loading {language} subtitles · {count} titles",
      pageConfirmedSubtitles: "Confirmed subtitles: {languages}",
      pageUnsupportedBadge: "Subtitle rule not met",
      pageUnsupportedBadgeTitle: "Confirmed not to match the selected subtitle rule",
      pageCachedSuffix: " · cached"
    })
  });

  const shortNames = Object.freeze({
    "zh-hans": Object.freeze({ "zh-hant": "繁中", "zh-hans": "简中", en: "英文", th: "泰文" }),
    "zh-hant": Object.freeze({ "zh-hant": "繁中", "zh-hans": "簡中", en: "英文", th: "泰文" }),
    en: Object.freeze({ "zh-hant": "Trad. Chinese", "zh-hans": "Simpl. Chinese", en: "English", th: "Thai" })
  });

  function normalizeUiLanguage(value) {
    const code = String(value || "").toLowerCase();
    return Object.hasOwn(UI_LANGUAGE_TAGS, code) ? code : DEFAULT_UI_LANGUAGE;
  }

  function format(template, values = {}) {
    return String(template || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key) => (
      Object.hasOwn(values, key) ? String(values[key]) : ""
    ));
  }

  function t(locale, key, values) {
    const normalized = normalizeUiLanguage(locale);
    const template = messages[normalized]?.[key] ?? messages[DEFAULT_UI_LANGUAGE]?.[key] ?? key;
    return format(template, values);
  }

  function languageTag(code) {
    const normalized = String(code || "").toLowerCase();
    if (normalized === "zh-hant") {
      return "zh-Hant";
    }
    if (normalized === "zh-hans") {
      return "zh-Hans";
    }
    if (normalized === "fr-ca") {
      return "fr-CA";
    }
    return normalized;
  }

  function languageName(locale, code, options = {}) {
    const normalizedLocale = normalizeUiLanguage(locale);
    const normalizedCode = String(code || "").toLowerCase();
    if (options.short && shortNames[normalizedLocale]?.[normalizedCode]) {
      return shortNames[normalizedLocale][normalizedCode];
    }
    try {
      const displayNames = new Intl.DisplayNames([UI_LANGUAGE_TAGS[normalizedLocale]], {
        type: "language"
      });
      return displayNames.of(languageTag(normalizedCode)) || normalizedCode;
    } catch (_error) {
      return shortNames[normalizedLocale]?.[normalizedCode] || normalizedCode;
    }
  }

  function languageBadgePresentation(locale, codes) {
    const normalizedLocale = normalizeUiLanguage(locale);
    const normalizedCodes = Array.from(new Set(Array.from(codes || [])
      .map((code) => String(code || "").toLowerCase())
      .filter(Boolean)));
    const labels = normalizedCodes
      .map((code) => languageName(normalizedLocale, code, { short: true }))
      .filter(Boolean);
    const text = labels.join(" · ");
    return {
      codes: normalizedCodes,
      lang: UI_LANGUAGE_TAGS[normalizedLocale],
      text,
      title: text ? t(normalizedLocale, "pageConfirmedSubtitles", { languages: text }) : ""
    };
  }

  function unsupportedBadgePresentation(locale) {
    const normalizedLocale = normalizeUiLanguage(locale);
    return {
      lang: UI_LANGUAGE_TAGS[normalizedLocale],
      text: t(normalizedLocale, "pageUnsupportedBadge"),
      title: t(normalizedLocale, "pageUnsupportedBadgeTitle")
    };
  }

  function createUiLanguageController(initialValue = DEFAULT_UI_LANGUAGE, onChange = () => {}) {
    let value = normalizeUiLanguage(initialValue);
    let revision = 0;

    function apply(nextValue) {
      const next = normalizeUiLanguage(nextValue);
      const previous = value;
      value = next;
      revision += 1;
      const changed = next !== previous;
      if (changed && typeof onChange === "function") {
        onChange(next, previous);
      }
      return { applied: true, changed, revision, value };
    }

    return Object.freeze({
      get value() {
        return value;
      },
      get revision() {
        return revision;
      },
      apply,
      hydrate(nextValue, expectedRevision) {
        if (revision !== expectedRevision) {
          return { applied: false, changed: false, revision, value };
        }
        return apply(nextValue);
      }
    });
  }

  function messageKeys(locale) {
    return Object.keys(messages[normalizeUiLanguage(locale)]).sort();
  }

  return Object.freeze({
    DEFAULT_UI_LANGUAGE,
    UI_LANGUAGE_TAGS,
    normalizeUiLanguage,
    t,
    languageName,
    languageBadgePresentation,
    unsupportedBadgePresentation,
    createUiLanguageController,
    messageKeys
  });
});
