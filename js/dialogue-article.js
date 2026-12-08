const requiredText = (value, label) => {
  if (!value || !value.trim()) {
    throw new Error(`${label}がありません。`);
  }
  return value.trim();
};

// CSVを1文字ずつ読み、引用符で囲まれた値のカンマや改行を区切りとして扱わないようにします。
const parseCsv = (source) => {
  const rows = [];
  let row = [];
  let field = "";
  // inQuotesは引用符の内側を、afterQuoteは閉じ引用符の直後を表します。
  let inQuotes = false;
  let afterQuote = false;
  // Excelなどが付けるBOMを先頭から除き、ヘッダー名の比較を安定させます。
  const text = source.replace(/^\uFEFF/, "");

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    // 引用符の内側では、区切り文字や改行も値の一部として追加します。
    if (inQuotes) {
      if (character === '"') {
        // ""はCSV上のエスケープされた引用符として扱います。
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          // 2つ続かない引用符は、このフィールドを閉じます。
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    // 閉じ引用符の後は、列区切りか行区切りだけを受け付けます。
    if (afterQuote) {
      if (character === ",") {
        row.push(field);
        field = "";
        afterQuote = false;
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && text[index + 1] === "\n") {
          index += 1;
        }
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        afterQuote = false;
      } else {
        throw new Error("CSVの引用符の後に不要な文字があります。");
      }
      continue;
    }

    // 引用符で囲む場合は、フィールドの先頭から始める必要があります。
    if (character === '"') {
      if (field) {
        throw new Error("CSVの引用符の位置が正しくありません。");
      }
      inQuotes = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  // ファイル末尾で引用符が閉じていなければ、CSVの形式エラーです。
  if (inQuotes) {
    throw new Error("CSVの引用符が閉じられていません。");
  }
  // 最終行に改行がなくても、最後のフィールドを結果へ追加します。
  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
};

// CSVの内容を検証し、会話と画像を原稿の順番のまま保持します。
const parseArticle = (source) => {
  const rows = parseCsv(source);
  // 列の追加や順序変更による読み違いを避けるため、指定のヘッダーを必須にします。
  if (!rows.length || rows[0].map((cell) => cell.trim()).join(",") !== "type,key,text,image") {
    throw new Error("CSVの先頭行は type,key,text,image にしてください。");
  }

  const article = { content: [], characters: [], references: [] };
  // meta行のキーと、画面表示・エラー表示に使うプロパティ名を対応付けます。
  const metadata = {
    eyebrow: ["eyebrow", "記事の案内"],
    title: ["title", "記事タイトル"],
    introduction: ["introduction", "導入文"],
    footer: ["footer", "記事の補足"]
  };
  // メタ情報行だけを集め、必要な項目の不足・重複・未対応を事前に検出します。
  const metaRows = rows.slice(1).filter((row) => row[0] && row[0].trim() === "meta");
  const metaKeys = metaRows.map((row) => row[1] ? row[1].trim() : "");
  const expectedMetaKeys = Object.keys(metadata);
  const missingMetaKeys = expectedMetaKeys.filter((key) => !metaKeys.includes(key));
  const duplicateMetaKeys = expectedMetaKeys.filter((key) => metaKeys.filter((metaKey) => metaKey === key).length > 1);
  const unknownMetaKeys = metaKeys.filter((key) => !metadata[key]);

  // 行数だけでは判別できない誤りも含め、問題の種類が分かるメッセージを作ります。
  if (metaRows.length !== expectedMetaKeys.length || missingMetaKeys.length || duplicateMetaKeys.length || unknownMetaKeys.length) {
    const countMessage = metaRows.length > expectedMetaKeys.length
      ? "meta行が多すぎます。"
      : metaRows.length < expectedMetaKeys.length
        ? "meta行が不足しています。"
        : "meta行の項目に誤りがあります。";
    const details = [];
    if (missingMetaKeys.length) {
      details.push(`不足項目: ${missingMetaKeys.join(", ")}`);
    }
    if (duplicateMetaKeys.length) {
      details.push(`重複項目: ${duplicateMetaKeys.join(", ")}`);
    }
    if (unknownMetaKeys.length) {
      details.push(`未対応項目: ${unknownMetaKeys.join(", ")}`);
    }
    throw new Error(`${countMessage}${details.length ? ` ${details.join("。")}` : ""}`);
  }

  rows.slice(1).forEach((row, index) => {
    // ヘッダーを1行目として数えるため、配列の位置に1を足します。
    const rowNumber = index + 2;
    // 空行や、区切りだけで構成された空の行は記事データに含めません。
    if (row.every((cell) => !cell.trim())) {
      return;
    }
    const type = row[0] ? row[0].trim() : "";
    if (type === "image") {
      // image行は2列目が任意のキャプション、3列目が画像パスです。4列目は空欄のみ許可します。
      if (row.length !== 3 && !(row.length === 4 && !row[3].trim())) {
        throw new Error(`CSVの${rowNumber}行目のimage行は3列目まで入力し、4列目は空にしてください。`);
      }
      const caption = row[1] ? row[1].trim() : "";
      const imagePath = requiredText(row[2], `CSVの${rowNumber}行目の画像パス`);
      let imageUrl;
      try {
        // 相対パスは記事HTMLの場所を基準に絶対URLへ解決します。
        imageUrl = new URL(imagePath, document.baseURI);
      } catch (error) {
        const details = error instanceof Error ? ` ${error.message}` : "";
        throw new Error(`CSVの${rowNumber}行目の画像パスがURLとして不正です。${details}`);
      }
      // 任意のスキームを許可せず、通常の画像参照に必要な形式だけを受け付けます。
      if (!["http:", "https:", "blob:"].includes(imageUrl.protocol)) {
        throw new Error(`CSVの${rowNumber}行目の画像パスは相対パス、HTTP(S)、またはblob URLにしてください。`);
      }
      // content配列に追加しておくことで、会話と画像の並びをCSVどおりに保ちます。
      article.content.push({
        type: "image",
        caption,
        src: imageUrl.href
      });
      return;
    }
    if (type === "character") {
      // character行は話者名と紹介文を必須にし、会話の前にまとめて表示します。
      if (row.length !== 4 || row[3].trim()) {
        throw new Error(`CSVの${rowNumber}行目のcharacter行は4列にし、4列目は空にしてください。`);
      }
      const characterName = requiredText(row[1], `CSVの${rowNumber}行目のキャラクター名`);
      const description = requiredText(row[2], `CSVの${rowNumber}行目のキャラクター紹介`);
      if (article.characters.some((character) => character.name === characterName)) {
        throw new Error(`キャラクター「${characterName}」が重複しています。`);
      }
      article.characters.push({ name: characterName, description });
      return;
    }
    if (type === "reference") {
      // 参考文献は1行につき1件とし、タイトルと任意のURLを別々に入力します。
      if (row.length !== 4 || row[3].trim()) {
        throw new Error(`CSVの${rowNumber}行目のreference行は4列にし、4列目は空にしてください。`);
      }
      const title = requiredText(row[1], `CSVの${rowNumber}行目の参考文献名`);
      const referencePath = row[2].trim();
      let url = "";
      if (referencePath) {
        try {
          // 相対パスはHTMLの場所を基準に解決し、リンク先をHTTP(S)に限定します。
          const referenceUrl = new URL(referencePath, document.baseURI);
          if (!["http:", "https:"].includes(referenceUrl.protocol)) {
            throw new Error("参考文献のURLはHTTPまたはHTTPSにしてください。");
          }
          url = referenceUrl.href;
        } catch (error) {
          const details = error instanceof Error ? ` ${error.message}` : "";
          throw new Error(`CSVの${rowNumber}行目の参考文献URLが不正です。${details}`);
        }
      }
      article.references.push({ title, url });
      return;
    }
    if (row.length !== 4) {
      throw new Error(`CSVの${rowNumber}行目は4列にしてください。`);
    }

    // 会話・メタ情報のセルは前後の空白を除いてから種類別に処理します。
    const [, key, value, image] = row.map((cell) => cell.trim());
    if (type === "meta") {
      const field = metadata[key];
      if (!field) {
        throw new Error(`CSVの${rowNumber}行目の項目「${key}」は使えません。`);
      }
      const [property, label] = field;
      // 同じ項目が複数回設定された場合、後勝ちにせず入力ミスとして知らせます。
      if (article[property]) {
        throw new Error(`${label}が重複しています。`);
      }
      article[property] = requiredText(value, label);
    } else if (type === "dialogue") {
      // セリフは表示順を保ってcontentへ積み、話者画像の指定も一緒に保持します。
      article.content.push({
        type: "dialogue",
        speaker: requiredText(key, `CSVの${rowNumber}行目の話者名`),
        text: requiredText(value, `CSVの${rowNumber}行目のセリフ`),
        image
      });
    } else {
      throw new Error(`CSVの${rowNumber}行目の種類は meta、character、dialogue、image、reference のいずれかにしてください。`);
    }
  });

  // 必須メタ情報は読み込み後にも確認し、空欄のまま表示されるのを防ぎます。
  requiredText(article.eyebrow, "記事の案内");
  requiredText(article.title, "記事タイトル");
  requiredText(article.introduction, "導入文");
  requiredText(article.footer, "記事の補足");
  // 画像だけの記事にならないよう、会話が最低1件あることを確認します。
  if (!article.content.some((entry) => entry.type === "dialogue")) {
    throw new Error("会話がありません。");
  }
  return article;
};

// 登場人物の紹介は、会話欄より前にカードとして表示します。
const createCharacterAvatar = (name) => {
  const avatar = document.createElement("span");
  avatar.className = "character-avatar";
  avatar.setAttribute("aria-hidden", "true");

  const initial = document.createElement("span");
  initial.className = "character-avatar-initial";
  initial.textContent = Array.from(name)[0];
  avatar.append(initial);

  // 話者名と一致するフォルダのdefault.pngだけを紹介アイコンに使います。
  const isSafeFolderName = !/[\\/]/.test(name) && ![".", ".."].includes(name);
  if (isSafeFolderName) {
    const image = document.createElement("img");
    image.alt = "";
    image.addEventListener("load", () => avatar.classList.add("has-image"), { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    avatar.append(image);
    image.src = `images/${encodeURIComponent(name)}/default.png`;
  }

  return avatar;
};

const renderCharacterIntroductions = (characters) => {
  const section = document.getElementById("character-introductions");
  const list = document.getElementById("character-list");
  section.hidden = characters.length === 0;

  characters.forEach((character) => {
    const item = document.createElement("li");
    item.className = "character-card";

    const avatar = createCharacterAvatar(character.name);

    const name = document.createElement("h3");
    name.className = "character-name";
    name.textContent = character.name;

    const description = document.createElement("p");
    description.className = "character-description";
    description.textContent = character.description;

    const details = document.createElement("div");
    details.className = "character-details";
    details.append(name, description);

    item.append(avatar, details);
    list.append(item);
  });
};

// 参考文献はCSVの行ごとに一覧へ追加し、URLがある項目だけリンクにします。
const renderReferences = (references) => {
  const list = document.getElementById("reference-list");

  references.forEach((reference) => {
    const item = document.createElement("li");
    if (reference.url) {
      const link = document.createElement("a");
      link.href = reference.url;
      link.textContent = reference.title;
      item.append(link);
    } else {
      item.textContent = reference.title;
    }
    list.append(item);
  });
};

// 検証済みの原稿から会話と画像を順番に描画します。
const renderArticle = (article) => {
  // CSVのメタ情報を対応するHTML要素へ挿入します。textContentでHTMLとして解釈されないようにします。
  document.getElementById("eyebrow").textContent = article.eyebrow;
  document.getElementById("article-title").textContent = article.title;
  document.getElementById("introduction").textContent = article.introduction;
  document.getElementById("footer-text").textContent = article.footer;
  document.title = article.title;

  // 紹介と参考文献をそれぞれCSVの内容から描画します。
  renderCharacterIntroductions(article.characters);
  renderReferences(article.references);

  const conversation = document.getElementById("conversation");
  // 同じ話者には同じ左右位置を割り当てます。
  const speakerStyles = new Map();
  article.content.forEach((entry) => {
    if (entry.type === "image") {
      // 画像行はfigureとして追加し、キャプションが空なら画像だけを表示します。
      const item = document.createElement("li");
      item.className = "article-image";

      const figure = document.createElement("figure");
      figure.className = "article-image-figure";

      const image = document.createElement("img");
      // キャプションを代替テキストにも使い、読み込み失敗時は同じ場所に説明を表示します。
      image.alt = entry.caption;
      image.addEventListener("error", () => {
        const errorMessage = document.createElement("p");
        errorMessage.className = "image-load-error";
        errorMessage.textContent = `画像を読み込めませんでした: ${entry.src}`;
        figure.replaceChild(errorMessage, image);
        console.error(`画像を読み込めませんでした: ${entry.src}`);
      }, { once: true });

      // 画像を先にfigureへ組み立て、キャプションがある場合だけ追加します。
      figure.append(image);
      if (entry.caption) {
        const caption = document.createElement("figcaption");
        caption.className = "image-caption";
        caption.textContent = entry.caption;
        figure.append(caption);
      }
      item.append(figure);
      conversation.append(item);
      // DOMに追加してからsrcを設定し、画像の読み込みを開始します。
      image.src = entry.src;
      return;
    }

    // 初めて登場した話者に左右位置を割り当て、再登場時には同じ位置を使います。
    const message = entry;
    let style = speakerStyles.get(message.speaker);
    if (!style) {
      style = speakerStyles.size % 2 === 0 ? "speaker-a" : "speaker-b";
      speakerStyles.set(message.speaker, style);
    }

    const item = document.createElement("li");
    item.classList.add("message", style);

    // アイコン画像の読み込み中・失敗時にも表示できるよう、話者名の先頭文字を用意します。
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden", "true");
    const avatarInitial = document.createElement("span");
    avatarInitial.className = "avatar-initial";
    avatarInitial.textContent = Array.from(message.speaker)[0];
    avatar.append(avatarInitial);

    // 画像名は拡張子を省略できます。未指定なら話者フォルダのdefault.pngを使います。
    const imageName = message.image
      ? (/\.png$/i.test(message.image) ? message.image : `${message.image}.png`)
      : "default.png";
    // CSVからフォルダ移動を含むパスが渡されても、images配下以外を参照しないようにします。
    const isSafeImagePath = !/[\\/]/.test(message.speaker)
      && ![".", ".."].includes(message.speaker)
      && !/[\\/]/.test(imageName)
      && ![".", ".."].includes(imageName);
    if (isSafeImagePath) {
      const avatarImage = document.createElement("img");
      const defaultImageUrl = `images/${encodeURIComponent(message.speaker)}/default.png`;
      // default画像自体の読み込みに失敗した場合、再試行せず文字アイコンに戻します。
      let isLoadingDefaultImage = imageName.toLowerCase() === "default.png";
      avatarImage.className = "avatar-image";
      avatarImage.alt = "";
      // 画像が読めたときだけ文字アイコンを隠し、画像を表示します。
      avatarImage.addEventListener("load", () => avatar.classList.add("has-image"));
      avatarImage.addEventListener("error", () => {
        // 指定画像がなければdefault.pngを一度だけ試し、それも失敗したら文字アイコンを残します。
        if (!isLoadingDefaultImage) {
          isLoadingDefaultImage = true;
          avatarImage.src = defaultImageUrl;
          return;
        }
        avatar.classList.remove("has-image");
        avatarImage.remove();
      });
      avatar.append(avatarImage);
      // 指定画像がdefault.pngなら同じ画像を二重に試さず、そのまま読み込みます。
      avatarImage.src = imageName.toLowerCase() === "default.png"
        ? defaultImageUrl
        : `images/${encodeURIComponent(message.speaker)}/${encodeURIComponent(imageName)}`;
    }

    // 話者プロフィールとセリフを別要素にし、CSSで位置と吹き出しを整えます。
    const profile = document.createElement("div");
    profile.className = "speaker-profile";

    const name = document.createElement("span");
    name.className = "speaker-name";
    name.textContent = message.speaker;

    const speech = document.createElement("p");
    speech.className = "speech";
    speech.textContent = message.text;

    profile.append(avatar, name);
    item.append(profile, speech);
    conversation.append(item);
  });
};

// HTMLと原稿を分離し、HTMLファイルと同じ場所にあるdialogue.csvを取得します。
fetch("dialogue.csv")
  .then((response) => {
    // HTTPエラーも後続のcatchで記事表示エラーとして案内できるようにします。
    if (!response.ok) {
      throw new Error(`dialogue.csvを読み込めませんでした (${response.status})。`);
    }
    return response.text();
  })
  // CSVを検証・構造化してから記事へ描画します。
  .then(parseArticle)
  .then(renderArticle)
  .catch((error) => {
    // 読み込み・検証・描画中のエラーを画面と開発者コンソールの両方に出します。
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorBox = document.getElementById("load-error");
    const localServerHint = window.location.protocol === "file:"
      ? " HTMLをfile://で直接開くとCSVを読み込めません。プロジェクトフォルダで `py -m http.server 8000` を実行し、http://localhost:8000/dialogue-article.html を開いてください。"
      : "";
    errorBox.textContent = `記事を表示できませんでした: ${errorMessage}${localServerHint} お困りの際はtemplateフォルダを参照してください`;
    errorBox.hidden = false;
    console.error(error);
  });
