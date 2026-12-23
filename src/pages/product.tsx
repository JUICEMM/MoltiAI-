// V2-M6／V2-M7 產品頁共用版面：定位、功能、方案、提醒、CTA、官方來源與擷取日期。
import { ExternalLink } from 'lucide-react';
import { PageHeader } from '../layout';
import { Card } from '../components/ui';
import type { ProductContent } from '../products/copy';

export function ProductPage({ content }: { content: ProductContent }) {
  return (
    <main className="v2Page" data-testid={'page-' + content.id}>
      <PageHeader eyebrow={content.module + ' · ' + (content.eyebrow ?? '產品頁')} title={content.title} description={content.positioning} />

      <Card title={content.featuresTitle}>
        <ul className="productList">{content.features.map((f) => <li key={f}>{f}</li>)}</ul>
      </Card>

      {content.systems && (
        <Card title="支援系統">
          <ul className="productList">{content.systems.map((s) => <li key={s}>{s}</li>)}</ul>
        </Card>
      )}

      {content.plans && content.plans.length > 0 && (
      <Card title={content.plansTitle ?? '方案'}>
        <div className="productTableWrap">
          <table className="productTable" data-testid={'plans-' + content.id}>
            <thead><tr><th>方案</th><th>價格</th><th>內容</th></tr></thead>
            <tbody>
              {content.plans.map((plan) => (
                <tr key={plan.name}>
                  <td>{plan.name}</td>
                  <td className={plan.pending ? 'pending' : undefined}>{plan.price}</td>
                  <td>{plan.detail ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      )}

      {content.extras && (
        <Card title={content.extras.title}>
          <ul className="productList">{content.extras.items.map((x) => <li key={x}>{x}</li>)}</ul>
        </Card>
      )}

      <Card title="使用前請注意">
        <ul className="productList">{content.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
      </Card>

      <Card title="下一步">
        <p>{content.cta}</p>
        <div className="buttonRow">
          {content.officialLinks.map((l) => (
            <a key={l.url} className="secondaryButton" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}<ExternalLink size={14} aria-hidden="true" /></a>
          ))}
        </div>
      </Card>

      <Card title="資料來源與擷取日期">
        <ul className="productList productSources" data-testid={'sources-' + content.id}>
          {content.sources.map((s) => (
            <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.url}</a>（擷取日：{s.captured}）</li>
          ))}
        </ul>
      </Card>
    </main>
  );
}
