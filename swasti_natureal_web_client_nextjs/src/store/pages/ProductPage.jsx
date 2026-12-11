'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from '@/router';
import { Banknote, Check, Heart, PackageX, Share2, ShoppingBag, Truck, Zap } from 'lucide-react';
import { storeApi } from '../api.js';
import { useApi } from '../../hooks/useApi.js';
import { useCart } from '../context/CartContext.jsx';
import { useWishlist } from '../context/WishlistContext.jsx';
import { useStore } from '../context/StoreContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money } from '../../lib/format.js';
import { ProductGrid } from '../components/ProductCard.jsx';
import { Container, EmptyBlock, Price, ProductImage, QuantityStepper, SaleBadge, SectionHeading, Skel, Stars, StockBadge, btn } from '../components/ui.jsx';
import { recentlyViewed, rememberViewed, usePageMeta } from '../lib/helpers.js';
import Reviews from '../components/Reviews.jsx';

function Gallery({ product }) {
  const images = useMemo(() => [product.image, product.thumbnail, ...(product.gallery ?? [])].filter(Boolean).filter((url, index, list) => list.indexOf(url) === index), [product]);
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(null);
  useEffect(() => setActive(0), [product.id]);
  const src = images[active];

  return (
    <div className="md:sticky md:top-28 md:self-start lg:top-32">
      <div
        className="relative aspect-square cursor-zoom-in overflow-hidden rounded-2xl bg-stone-100 ring-1 ring-stone-200/70 sm:rounded-3xl"
        onMouseMove={(event) => {
          if (!src) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setZoom({ x: ((event.clientX - rect.left) / rect.width) * 100, y: ((event.clientY - rect.top) / rect.height) * 100 });
        }}
        onMouseLeave={() => setZoom(null)}
      >
        <ProductImage src={src} alt={product.name} />
        {zoom && src && <div aria-hidden="true" className="absolute inset-0 hidden bg-white bg-no-repeat sm:block" style={{ backgroundImage: `url("${src}")`, backgroundSize: '220%', backgroundPosition: `${zoom.x}% ${zoom.y}%` }} />}
        <SaleBadge percentage={product.discountPercentage} className="absolute top-3 left-3 text-xs sm:top-4 sm:left-4 sm:text-sm" />
      </div>
      {images.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:mt-4 sm:gap-3">
          {images.map((url, index) => (
            <button key={url} type="button" onClick={() => setActive(index)} aria-label={`Image ${index + 1}`} aria-current={index === active} className={`h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-xl ring-2 transition sm:h-20 sm:w-20 sm:rounded-2xl ${index === active ? 'ring-emerald-700' : 'ring-transparent hover:ring-stone-300'}`}>
              <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function InfoTable({ product }) {
  const dims = product.dimensions ?? {};
  const rows = [
    ['SKU', product.sku],
    ['Brand', product.brand],
    ['Category', product.category?.name],
    ['Subcategory', product.subcategory?.name],
    ['Weight', product.weight ? `${product.weight} kg` : null],
    ['Dimensions', dims.length || dims.width || dims.height ? `${dims.length || 0} × ${dims.width || 0} × ${dims.height || 0} cm` : null],
    ['Colours', product.colors?.join(', ')],
    ['Sizes', product.sizes?.join(', ')],
    ['Material', product.material],
    ['Warranty', product.warranty],
    ['Tags', product.tags?.join(', ')],
  ].filter(([, value]) => value);
  return (
    <dl className="divide-y divide-stone-100 overflow-hidden rounded-2xl ring-1 ring-stone-200/70">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 px-4 py-3 text-sm odd:bg-stone-50/60 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4 sm:px-5 sm:py-3.5">
          <dt className="font-semibold text-stone-700">{label}</dt><dd className="break-words text-stone-800">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const Prose = ({ text }) => <div className="max-w-3xl leading-relaxed whitespace-pre-line text-stone-700">{text}</div>;

function Tabs({ product }) {
  const [reviewCount, setReviewCount] = useState(product.ratingCount ?? 0);
  useEffect(() => setReviewCount(product.ratingCount ?? 0), [product.id, product.ratingCount]);
  const tabs = [
    product.description && { key: 'description', label: 'Description', body: <Prose text={product.description} /> },
    { key: 'info', label: 'Product information', body: <InfoTable product={product} /> },
    product.ingredients && { key: 'ingredients', label: 'Ingredients', body: <Prose text={product.ingredients} /> },
    product.howToUse && { key: 'how', label: 'How to use', body: <Prose text={product.howToUse} /> },
    product.benefits && { key: 'benefits', label: 'Benefits', body: <Prose text={product.benefits} /> },
    { key: 'reviews', label: `Reviews (${reviewCount})`, body: <Reviews product={product} onCountChange={setReviewCount} /> },
  ].filter(Boolean);
  const [active, setActive] = useState(tabs[0].key);
  useEffect(() => setActive(tabs[0].key), [product.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // "#reviews" (rating link under the title, shared links) opens the Reviews tab and scrolls to it.
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== '#reviews') return;
      setActive('reviews');
      requestAnimationFrame(() => document.getElementById('details')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [product.id]);
  const current = tabs.find((tab) => tab.key === active) ?? tabs[0];
  const tablist = useRef(null);
  // Keep the active tab visible in the scrollable tab strip (phones), without scrolling the page.
  useEffect(() => {
    const strip = tablist.current;
    const tab = strip?.querySelector('[aria-selected="true"]');
    if (strip && tab) strip.scrollTo({ left: tab.offsetLeft - strip.clientWidth / 2 + tab.clientWidth / 2, behavior: 'smooth' });
  }, [current.key]);
  return (
    <section className="mt-10 scroll-mt-28 sm:mt-16" id="details">
      <div ref={tablist} role="tablist" aria-label="Product details" className="flex gap-1 overflow-x-auto border-b border-stone-200 [scrollbar-width:none]">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" role="tab" id={`tab-${tab.key}`} aria-selected={tab.key === current.key} aria-controls={`panel-${tab.key}`} onClick={() => setActive(tab.key)} className={`-mb-px shrink-0 cursor-pointer border-b-2 px-3.5 py-3 text-sm font-semibold whitespace-nowrap transition sm:px-5 sm:py-3.5 ${tab.key === current.key ? 'border-emerald-800 text-emerald-900' : 'border-transparent text-stone-500 hover:text-stone-900'}`}>{tab.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${current.key}`} aria-labelledby={`tab-${current.key}`} className="py-6 sm:py-8">{current.body}</div>
    </section>
  );
}

function FrequentlyBought({ product }) {
  const cart = useCart();
  const toast = useToast();
  const items = [product, ...product.frequentlyBoughtTogether.filter((item) => item.inStock)].slice(0, 4);
  if (items.length < 2) return null;
  const total = items.reduce((sum, item) => sum + item.price, 0);
  return (
    <section className="mt-10 rounded-3xl bg-emerald-50/60 p-4 ring-1 ring-emerald-900/5 sm:mt-16 sm:p-8">
      <h2 className="font-serif text-xl font-semibold text-emerald-950 sm:text-2xl">Frequently bought together</h2>
      <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
        <ul className="-mx-1 flex items-start gap-1.5 overflow-x-auto px-1 pt-1 pb-2 [scrollbar-width:none] sm:gap-3">
          {items.map((item, index) => (
            <li key={item.id} className="flex shrink-0 items-start gap-1.5 sm:gap-3">
              {index > 0 && <span aria-hidden="true" className="mt-[42px] grid h-6 w-6 place-items-center rounded-full bg-white text-sm font-bold text-emerald-700 ring-1 ring-emerald-900/10 sm:mt-[52px]">+</span>}
              <Link to={`/product/${item.slug}`} className="group block w-[104px] sm:w-32">
                <div className="aspect-square overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 transition group-hover:ring-emerald-300"><ProductImage src={item.thumbnail || item.image} alt={item.name} /></div>
                <p className="mt-2 line-clamp-2 text-xs leading-snug font-medium text-balance text-stone-800">{item.name}</p>
                <p className="mt-0.5 text-sm font-bold text-emerald-900 tabular-nums">{money(item.price)}</p>
              </Link>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-emerald-900/5 lg:min-w-60 lg:flex-col lg:items-stretch lg:p-5">
          <div>
            <p className="text-sm text-stone-600">Total for {items.length} items</p>
            <p className="font-serif text-2xl font-semibold text-emerald-950 tabular-nums">{money(total)}</p>
          </div>
          <button type="button" onClick={() => { const added = items.filter((item) => cart.add(item, 1, { silent: true })).length; if (added) toast.success(`${added} item${added > 1 ? 's' : ''} added to cart`); else toast.info('These items are already in your cart at the maximum available quantity'); }} className={`${btn.primary} h-11 shrink-0 px-5 text-sm`}><ShoppingBag size={16} className="shrink-0" /> Add all to cart</button>
        </div>
      </div>
    </section>
  );
}

function RecentlyViewed({ productId }) {
  const ids = recentlyViewed(productId).slice(0, 4);
  const { data } = useApi(() => (ids.length ? storeApi.get('/store/products', { ids: ids.join(','), limit: 4 }) : Promise.resolve({ items: [] })), [productId]);
  if (!data?.items?.length) return null;
  return (
    <section className="mt-10 sm:mt-16">
      <SectionHeading title="Recently viewed" />
      <ProductGrid products={data.items} />
    </section>
  );
}

function ProductSkeleton() {
  return (
    <Container className="py-10" aria-busy="true">
      <div className="grid gap-6 md:grid-cols-2 md:gap-8 lg:gap-16">
        <Skel className="aspect-square rounded-3xl" />
        <div className="space-y-4"><Skel className="h-4 w-32" /><Skel className="h-10 w-3/4" /><Skel className="h-5 w-40" /><Skel className="h-9 w-48" /><Skel className="h-24 w-full" /><Skel className="h-12 w-full rounded-full" /></div>
      </div>
    </Container>
  );
}

export default function ProductPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const cart = useCart();
  const wishlist = useWishlist();
  const toast = useToast();
  const { info } = useStore();
  const [quantity, setQuantity] = useState(1);
  const { data: product, loading, error } = useApi(() => storeApi.get(`/store/products/${slug}`), [slug]);
  usePageMeta(product?.seo?.title || product?.name, product?.seo?.description || product?.shortDescription);

  useEffect(() => {
    setQuantity(1);
    if (product?.id) rememberViewed(product.id);
  }, [product?.id]);

  if (loading && !product) return <ProductSkeleton />;
  if (error) {
    return <Container className="py-16"><EmptyBlock icon={PackageX} title="Product not found" message="It may have been removed or is no longer available." action={<Link to="/products" className={`${btn.primary} h-11`}>Browse products</Link>} /></Container>;
  }

  const max = product.availableQuantity ?? 99;
  const saved = wishlist.has(product.id);
  const inCart = cart.quantityOf(product.id);
  const addToCart = () => cart.add(product, quantity);
  const buyNow = () => { if (inCart || cart.add(product, quantity, { silent: true })) navigate('/checkout'); };
  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: product.name, url });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(url); toast.success('Link copied'); }
      else window.prompt('Copy this link', url);
    } catch { /* cancelled */ }
  }

  return (
    <>
      <Container className="py-5 sm:py-10">
        <nav aria-label="Breadcrumb" className="mb-4 text-xs text-stone-500 sm:mb-6">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li><Link to="/" className="hover:text-emerald-800">Home</Link></li><li>/</li>
            <li><Link to="/products" className="hover:text-emerald-800">Products</Link></li>
            {product.category && <><li>/</li><li><Link to={`/category/${product.category.slug}`} className="hover:text-emerald-800">{product.category.name}</Link></li></>}
            <li>/</li><li className="max-w-[60vw] truncate text-stone-700 sm:max-w-none">{product.name}</li>
          </ol>
        </nav>

        <div className="grid gap-6 md:grid-cols-2 md:gap-8 lg:gap-16">
          <Gallery product={product} />
          <div>
            {product.brand && <p className="text-xs font-semibold tracking-wider text-emerald-700 uppercase sm:text-sm">{product.brand}</p>}
            <h1 className="mt-1 font-serif text-[1.65rem] leading-tight font-semibold text-balance text-emerald-950 sm:text-3xl lg:text-4xl">{product.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:mt-3">
              <a href="#reviews" onClick={(event) => { event.preventDefault(); window.history.replaceState(null, '', '#reviews'); window.dispatchEvent(new HashChangeEvent('hashchange')); }} className="inline-flex items-center gap-2 rounded-full transition hover:opacity-80"><Stars value={product.ratingAverage} size={16} /><span className="font-semibold text-stone-800 tabular-nums">{product.ratingAverage ? product.ratingAverage.toFixed(1) : ''}</span><span className="text-stone-600 underline-offset-2 hover:underline">{product.ratingCount ? `${product.ratingCount} review${product.ratingCount === 1 ? '' : 's'}` : 'Be the first to review'}</span></a>
              <span className="text-stone-400">SKU: {product.sku}</span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mt-6">
              <Price price={product.price} regularPrice={product.regularPrice} size="lg" />
              {product.onSale && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 sm:px-3 sm:py-1 sm:text-sm">Save {money(product.regularPrice - product.price)} ({product.discountPercentage}%)</span>}
            </div>
            {info?.taxRate > 0 && <p className="mt-1 text-xs text-stone-500">VAT/tax is calculated at checkout.</p>}
            <StockBadge product={product} className="mt-4 text-sm" />
            {product.shortDescription && <p className="mt-4 leading-relaxed text-stone-700 sm:mt-5">{product.shortDescription}</p>}

            {/* Quantity + Add to cart on one row, Buy now full width below (phones/tablets); one row on wide screens. */}
            <div className="mt-6 grid grid-cols-[auto_minmax(0,1fr)] gap-3 sm:mt-8 xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
              <QuantityStepper value={quantity} onChange={setQuantity} max={max} />
              <button type="button" disabled={!product.inStock} onClick={addToCart} className={`${btn.primary} h-12 min-w-0 px-4 whitespace-nowrap`}><ShoppingBag size={18} className="shrink-0" /> {product.inStock ? 'Add to cart' : 'Out of stock'}</button>
              <button type="button" disabled={!product.inStock} onClick={buyNow} className={`${btn.accent} col-span-2 h-12 min-w-0 px-4 whitespace-nowrap xl:col-span-1`}><Zap size={18} className="shrink-0" /> Buy now</button>
            </div>
            {inCart > 0 && <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-emerald-800"><Check size={16} /> {inCart} in your cart · <Link to="/cart" className="font-semibold underline">View cart</Link></p>}
            <div className="mt-3 flex flex-wrap gap-2 sm:mt-4">
              <button type="button" onClick={() => wishlist.toggle(product)} aria-pressed={saved} className={`${btn.ghost} h-10 text-sm ${saved ? 'text-rose-600' : ''}`}><Heart size={17} className={saved ? 'fill-current' : ''} /> {saved ? 'Saved' : 'Add to wishlist'}</button>
              <button type="button" onClick={share} className={`${btn.ghost} h-10 text-sm`}><Share2 size={17} /> Share</button>
            </div>

            <div className="mt-6 divide-y divide-stone-100 rounded-2xl ring-1 ring-stone-200/80 sm:mt-8 sm:rounded-3xl">
              {info?.shippingMethods?.length > 0 && (
                <div className="flex gap-3 p-4 sm:gap-4 sm:p-5">
                  <Truck size={22} className="mt-0.5 shrink-0 text-emerald-700" />
                  <div className="text-sm">
                    <p className="font-semibold text-stone-900">Delivery</p>
                    <ul className="mt-1 space-y-1 text-stone-600">
                      {info.shippingMethods.map((method) => (
                        <li key={method.id}>{method.name}{method.zone ? ` (${method.zone})` : ''}: {method.charge ? money(method.charge) : 'Free'}{method.estimatedDelivery ? ` · ${method.estimatedDelivery}` : ''}{method.freeShippingThreshold ? ` · free over ${money(method.freeShippingThreshold)}` : ''}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <div className="flex gap-3 p-4 sm:gap-4 sm:p-5">
                <Banknote size={22} className="mt-0.5 shrink-0 text-emerald-700" />
                <div className="text-sm"><p className="font-semibold text-stone-900">Payment</p><p className="mt-1 text-stone-600">Cash on delivery — pay when your order arrives.</p></div>
              </div>
            </div>
          </div>
        </div>

        <Tabs product={product} />
        <FrequentlyBought product={product} />
        {product.related.length > 0 && (
          <section className="mt-10 sm:mt-16">
            <SectionHeading title="You may also like" />
            <ProductGrid products={product.related.slice(0, 4)} />
          </section>
        )}
        <RecentlyViewed productId={product.id} />
      </Container>

      {/* Add-to-cart card on phones/tablets, floating just above the bottom navigation bar */}
      <div className="fixed inset-x-3 bottom-[calc(var(--bottom-nav-h,0px)+0.5rem)] z-30 mx-auto flex max-w-2xl items-center gap-3 rounded-2xl bg-white/95 p-2.5 pl-4 shadow-[0_8px_30px_-8px_rgba(6,78,59,0.35)] ring-1 ring-stone-200 backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-stone-900">{product.name}</p><p className="text-sm font-bold text-emerald-900">{money(product.price)}</p></div>
        <button type="button" disabled={!product.inStock} onClick={addToCart} className={`${btn.primary} h-11 shrink-0 px-5 text-sm`}><ShoppingBag size={16} className="shrink-0" /> {product.inStock ? 'Add to cart' : 'Sold out'}</button>
      </div>
      <div className="h-24 lg:hidden" aria-hidden="true" />
    </>
  );
}
