export function cloudinaryThumb(url: string, size = 200): string {
    if (!url || !url.includes("res.cloudinary.com") || !url.includes("/upload/")) return url;
    return url.replace("/upload/", `/upload/w_${size},h_${size},c_fill,q_auto,f_auto/`);
}