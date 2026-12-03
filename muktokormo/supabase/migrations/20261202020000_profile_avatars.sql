-- Profile photos are public. Only the server writes to this bucket after validating the upload.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('profile-avatars', 'profile-avatars', true, 1048576, ARRAY['image/webp'])
ON CONFLICT (id) DO NOTHING;
