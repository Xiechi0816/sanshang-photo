// 只放公開的 API 網址，不放任何金鑰（Drive／LINE／帳號都在 Supabase Edge secrets）。
window.PHOTO_API_BASE = "https://ppgfnvshijqflyqwyyfw.supabase.co/functions/v1/photo-api";
// 雲端證件照：程式網址，和印在卡片 QR code 裡的客人頁網址。第二個印出去就不能改，改了舊卡片會全部掃不到。
window.ID_PHOTO_API_BASE = "https://ppgfnvshijqflyqwyyfw.supabase.co/functions/v1/id-photo";
window.ID_PHOTO_PAGE = "https://xiechi0816.github.io/sanshang-photo/p/";
