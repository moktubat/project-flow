const MAX_BYTES = 25 * 1024 * 1024;

export async function uploadFileToCloudinary(file: File): Promise<{ url: string; simulated?: boolean }> {
    if (file.size > MAX_BYTES) {
        throw new Error(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)}MB — please keep files under 25MB.`);
    }

    const sigRes = await fetch("/api/cloudinary/sign", { method: "POST", credentials: "include" });
    const sig = await sigRes.json().catch(() => null);

    if (!sigRes.ok || !sig?.signature) {
        return uploadViaServerFallback(file);
    }

    const form = new FormData();
    form.append("file", file);
    form.append("api_key", sig.apiKey);
    form.append("timestamp", String(sig.timestamp));
    form.append("signature", sig.signature);
    form.append("folder", sig.folder ?? "projectflow_workspace");

    if (sig.allowedFormats) form.append("allowed_formats", sig.allowedFormats);

    const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/auto/upload`, {
        method: "POST",
        body: form,
    });
    const data = await uploadRes.json().catch(() => null);

    if (!uploadRes.ok || !data?.secure_url) {
        throw new Error(data?.error?.message || `Upload failed (${uploadRes.status}).`);
    }
    return { url: data.secure_url };
}

async function uploadViaServerFallback(file: File): Promise<{ url: string; simulated?: boolean }> {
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