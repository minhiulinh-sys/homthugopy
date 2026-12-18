const Busboy = require("busboy");

const MAX_TOTAL = 5 * 1024 * 1024;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const fields = {};
    const attachments = [];
    let totalSize = 0;

    const busboy = Busboy({
      headers: req.headers,
      limits: { fileSize: MAX_TOTAL, files: 3, fields: 10 }
    });

    busboy.on("field", (name, value) => {
      fields[name] = value;
    });

    busboy.on("file", (name, stream, info) => {
      const chunks = [];
      stream.on("data", chunk => {
        totalSize += chunk.length;
        if (totalSize > MAX_TOTAL) {
          stream.resume();
          reject(new Error("Tổng dung lượng ảnh vượt quá 5MB."));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("end", () => {
        if (chunks.length) {
          attachments.push({
            filename: info.filename,
            content: Buffer.concat(chunks).toString("base64"),
            contentType: info.mimeType
          });
        }
      });
    });

    busboy.on("error", reject);
    busboy.on("finish", () => resolve({ fields, attachments }));
    req.pipe(busboy);
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ success: false, message: "Phương thức không hợp lệ." });
  }

  try {
    const { fields, attachments } = await parseMultipart(req);
    const message = (fields.message || "").trim();

    if (message.length < 10) {
      return res.status(400).json({ success: false, message: "Nội dung góp ý quá ngắn." });
    }

    const from = process.env.RESEND_FROM_EMAIL;
    const to = process.env.RESEND_TO_EMAIL;
    const apiKey = process.env.RESEND_API_KEY;

    if (!from || !to || !apiKey) {
      throw new Error("Thiếu cấu hình email trên server.");
    }

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "Góp ý mới từ Hòm thư góp ý",
        html: `
          <h2>Góp ý mới</h2>
          <p><b>Tên người gửi:</b> ${escapeHtml(fields.senderName || "Không cung cấp")}</p>
          <p><b>Đơn vị công tác:</b> ${escapeHtml(fields.unit || "Không cung cấp")}</p>
          <p><b>Nội dung:</b><br>${escapeHtml(message).replaceAll("\n", "<br>")}</p>
        `,
        attachments
      })
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.message || "Resend không thể gửi email.");
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
