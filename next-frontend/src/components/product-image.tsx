'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { ImagePlus, Loader2, Package, Trash2 } from 'lucide-react';
import { post } from '@/lib/api';
import { Button } from '@/components/ui/button';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

type PresignResult = { url: string; method?: string; key?: string };
type CachedUrl = { url: string; expiresAt: number };

// 签名 URL 默认 300 秒有效，提前 30 秒过期，避免列表重复请求
const presignCache = new Map<string, CachedUrl>();

function cacheKey(imageKey: string, variant: string) {
  return `${variant}|${imageKey}`;
}

async function presignImage(imageKey: string, variant: 'thumbnail' | 'original') {
  const key = cacheKey(imageKey, variant);
  const cached = presignCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const result = await post<PresignResult>('storage/presign', {
    method: 'GET',
    key: imageKey,
    variant,
  });
  if (!result?.url) throw new Error('获取图片预览地址失败');
  presignCache.set(key, { url: result.url, expiresAt: Date.now() + 270 * 1000 });
  return result.url;
}

export function ProductThumbnail({
  imageKey,
  size = 40,
  className = '',
}: {
  imageKey?: string | null;
  size?: number;
  className?: string;
}) {
  const key = (imageKey || '').trim();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl('');
    setFailed(false);
    if (!key) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const variant = key.startsWith('product/') ? 'thumbnail' : 'original';
    presignImage(key, variant)
      .then((signedUrl) => {
        if (active) setUrl(signedUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [key]);

  const dimension = { width: size, height: size };

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-bg ${className}`}
      style={dimension}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-brand" strokeWidth={1.8} />
      ) : url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt="商品图片"
          width={size}
          height={size}
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package className="h-1/2 w-1/2 text-brand" strokeWidth={1.6} />
      )}
    </div>
  );
}

export function ProductImageField({
  value,
  onChange,
  onBusyChange,
}: {
  value: string;
  onChange: (key: string) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasImage = Boolean((value || '').trim());

  const setBusy = (busy: boolean) => {
    setUploading(busy);
    onBusyChange?.(busy);
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploading) return;

    const extension = file.name.includes('.')
      ? file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || ''
      : '';
    if (!IMAGE_EXTENSIONS.has(extension)) {
      setError('仅支持 JPG、PNG、WebP、GIF、BMP 格式的商品图片');
      return;
    }
    if (file.size <= 0) {
      setError('所选图片为空，请重新选择');
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      setError('商品图片不能超过 10 MB');
      return;
    }

    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const uuid =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const key = `product/${now.getFullYear()}/${month}/${uuid}.${extension}`;

    setError(null);
    setUploadingName(file.name);
    setBusy(true);
    try {
      const presign = await post<PresignResult>('storage/presign', {
        method: 'PUT',
        key,
        variant: 'original',
      });
      if (!presign?.url || (presign.method && presign.method.toUpperCase() !== 'PUT')) {
        throw new Error('预签名接口返回的内容不完整');
      }
      const response = await fetch(presign.url, { method: 'PUT', body: file });
      if (!response.ok) throw new Error(`图片上传失败（HTTP ${response.status}）`);
      onChange(presign.key || key);
      toast.success('商品图片上传成功');
    } catch (e: any) {
      const message = e?.message || '商品图片上传失败';
      setError(message);
      toast.error(message);
    } finally {
      setUploadingName(null);
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-line-subtle bg-raised p-3">
      <div className="flex items-start gap-3.5">
        <ProductThumbnail imageKey={value} size={84} />
        <div className="min-w-0 flex-1">
          <p className="text-cn-xs leading-relaxed text-ink-2">
            {uploading
              ? `正在上传${uploadingName ? `「${uploadingName}」` : '商品图片'}…`
              : hasImage
                ? '商品图片已上传，保存后关联到商品档案'
                : '用于商品档案和前台收银展示，建议使用正方形图片'}
          </p>
          {uploading && (
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-raised">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-brand" />
            </div>
          )}
          {error && <p className="mt-1.5 text-cn-xs leading-relaxed text-bad">{error}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
              className="hidden"
              onChange={handleFile}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
            >
              <ImagePlus className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} />
              {hasImage ? '更换图片' : '选择图片'}
            </Button>
            {hasImage && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={uploading}
                className="text-bad hover:text-bad"
                onClick={() => {
                  onChange('');
                  setError(null);
                }}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" strokeWidth={1.5} />
                移除
              </Button>
            )}
          </div>
          <p className="mt-1.5 text-cn-xs text-ink-3">支持 JPG / PNG / WebP / GIF / BMP，最大 10 MB</p>
        </div>
      </div>
    </div>
  );
}