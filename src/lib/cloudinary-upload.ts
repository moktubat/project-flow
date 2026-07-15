export async function uploadFileToCloudinary(file: File): Promise<{ url: string; simulated?: boolean }> {
    const MAX_BYTES = 15 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
        throw new Error(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)}MB — please keep files under 15MB.`);
    }

    const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });

    const res = await fetch("/api/cloudinary/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base64Data, filename: file.name }),
    });

    let data: any;
    try {
        data = await res.json();
    } catch {
        throw new Error(res.status === 413 ? "File is too large for the server to accept." : `Upload failed (server returned ${res.status}).`);
    }

    if (!res.ok) throw new Error(data.error || "Upload failed");
    if (!data.url) throw new Error("Server did not return an image URL.");
    return data;
}