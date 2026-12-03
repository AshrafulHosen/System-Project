import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { getAccountAccess } from "@/lib/auth";
import { PROFILE_AVATAR_MAX_BYTES, PROFILE_AVATAR_TYPES } from "@/lib/profile-avatar";
import { securityLimit, securityResponse } from "@/lib/security/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
const BUCKET = "profile-avatars";

async function readImage(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return size > 0 ? Buffer.concat(chunks, size) : null;
      size += value.byteLength;
      if (size > PROFILE_AVATAR_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const type = request.headers.get("content-type");
  if (!type || !PROFILE_AVATAR_TYPES.includes(type)) {
    return securityResponse({ error: "Choose a JPEG, PNG or WebP photo." }, 415);
  }
  if (Number(request.headers.get("content-length")) > PROFILE_AVATAR_MAX_BYTES) {
    return securityResponse({ error: "Choose a photo no larger than 4 MB." }, 413);
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return securityResponse({ error: "Sign in to upload a profile photo." }, 401);
    const access = await getAccountAccess(supabase);
    if (access?.status !== "active" || (access.role !== "client" && access.role !== "freelancer")) {
      return securityResponse({ error: "A verified client or freelancer session is required." }, 403);
    }
    const profileTable = access.role === "client" ? "clients" : "freelancers";

    const retryAfter = await securityLimit(request, "profile-avatar", user.id, 8, 600);
    if (retryAfter) return securityResponse({ error: "Too many uploads. Try again later." }, 429, retryAfter);

    const input = await readImage(request);
    if (!input) return securityResponse({ error: "Choose a readable photo no larger than 4 MB." }, 413);
    let photo: Buffer;
    try {
      const image = sharp(input, { limitInputPixels: 24_000_000 });
      const info = await image.metadata();
      if (!PROFILE_AVATAR_TYPES.includes(`image/${info.format}`) || `image/${info.format}` !== type) {
        return securityResponse({ error: "The file contents must match its image type." }, 415);
      }
      photo = await image.rotate().resize(384, 384, { fit: "cover" }).webp({ quality: 84 }).toBuffer();
    } catch {
      return securityResponse({ error: "Could not read this image. Try a different photo." }, 400);
    }

    const { data: current, error: currentError } = await supabase
      .from(profileTable).select("avatar_url").eq("user_id", user.id).single();
    if (currentError || !current) return securityResponse({ error: "Could not load your profile." }, 503);

    const bucket = createAdminClient().storage.from(BUCKET);
    const folder = user.id + "/";
    const path = folder + randomUUID() + ".webp";
    const { error: uploadError } = await bucket.upload(path, photo, { contentType: "image/webp", cacheControl: "3600" });
    if (uploadError) {
      console.error("Profile photo upload failed", uploadError.message);
      if (/bucket not found/i.test(uploadError.message)) {
        return securityResponse({ error: "Profile photo uploads haven’t been set up yet." }, 503);
      }
      return securityResponse({ error: "Profile photo storage is unavailable. Try again later." }, 503);
    }
    const { data: { publicUrl } } = bucket.getPublicUrl(path);
    const update = supabase.from(profileTable).update({ avatar_url: publicUrl }).eq("user_id", user.id);
    const { data: saved, error: saveError } = await (current.avatar_url === null
      ? update.is("avatar_url", null) : update.eq("avatar_url", current.avatar_url)).select("id").maybeSingle();
    if (saveError) {
      const latest = await supabase.from(profileTable).select("avatar_url").eq("user_id", user.id).maybeSingle();
      if (latest.data?.avatar_url !== publicUrl) {
        if (latest.data) await bucket.remove([path]);
        return securityResponse({ error: "Could not save your photo. Try again." }, 503);
      }
    } else if (!saved) {
      await bucket.remove([path]);
      return securityResponse({ error: "Your photo changed in another session. Reload and try again." }, 409);
    }

    const { data: { publicUrl: ownPrefix } } = bucket.getPublicUrl(folder);
    if (current.avatar_url?.startsWith(ownPrefix)) {
      const previous = current.avatar_url.slice(ownPrefix.length);
      if (/^[a-f0-9-]{36}\.webp$/.test(previous)) await bucket.remove([folder + previous]);
    }
    return securityResponse({ avatarUrl: publicUrl });
  } catch {
    return securityResponse({ error: "Could not save your photo. Try again." }, 503);
  }
}
