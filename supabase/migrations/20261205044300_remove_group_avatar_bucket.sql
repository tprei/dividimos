SET lock_timeout = '5s';

DELETE FROM storage.buckets WHERE id = 'group-avatars';
