export interface ListRow {
  category: string;
  bidID: string;
  title: string;
  summary: string;
  status: string;
  closes: string;
  bidNo?: string;
}
export type Detail = Record<string, unknown>;

// The CivicPlus markup, as on washingtoncountymn.gov and maplegrovemn.gov (samples/washington-county-bids/); Blaine's
// optional Bid No. line as in samples/blaine-bids/bids-all.html.
function listRowHtml(row: ListRow): string {
  const bidNo = row.bidNo === undefined ? '' : `\n<span style="font-size:0.75em;"><strong>Bid No.</strong> ${row.bidNo}</span><br>`;
  const readOn =
    row.summary === ''
      ? ''
      : ` [<a href="bids.aspx?bidID=${row.bidID}" aria-label="Read on: ${row.title}">Read on<span class="visuallyHidden">: ${row.title}</span></a>]`;
  return `<div class="listItemsRow bid">
	<div class="bidTitle" style="vertical-align: top">
		<span><a href="bids.aspx?bidID=${row.bidID}">${row.title}</a></span><br>${bidNo}
		<span>${row.summary}${readOn}</span>
	</div>
	<div class="bidStatus">
	<div>		<span id="BidStatus${row.bidID}">Status:</span><br>		<span id="BidCloses${row.bidID}">Closes:</span>
	</div>	<div>		<span>${row.status}</span><br>		<span>${row.closes}</span>
	</div>
	</div>
</div>`;
}

export function listHtml(rows: ListRow[]): string {
  const categories = [...new Set(rows.map((row) => row.category))];
  const sections = categories.map((category) => {
    const inCategory = rows.filter((row) => row.category === category);
    return `<div class="bidsHeader listHeader">
		<span>${category}</span>
		<span>${inCategory.length} Bids</span>
</div>${inCategory.map(listRowHtml).join('')}`;
  });
  return `<html><body><div class="bidItems listItems">${sections.join('')}</div></body></html>`;
}

export function detailHtml(detail: Detail): string {
  const summaryRow = (label: string) => `<tr>
	<td style="width:18%"><span class="BidDetail"><strong>${label}:</strong></span></td>
	<td style="width:42%"><span class="BidDetailSpec">${detail[label]}${label === 'Bid Title' ? '<br>' : ''}</span></td>
</tr>`;
  const value = (label: string) => {
    if (label !== 'Related Documents') return String(detail[label]);
    const links = (detail[label] as { title: string; href: string }[]).map(
      (doc) => `<a target=_blank href=${doc.href}>${doc.title}</a><br>\n`,
    );
    return `<div class="relatedDocuments">${links.join('')}</div>`;
  };
  const detailRow = (label: string) => `<tr>
	<td style="background-color:rgb(255" >
		<span class="BidListHeader">${label}:</span>
	</td>
</tr>
<tr>
	<td ><span class="BidDetail">${value(label)}</span>
</tr>`;
  const summaryLabels = ['Bid Title', 'Category', 'Status'];
  const detailLabels = Object.keys(detail).filter((label) => label !== 'bidID' && !summaryLabels.includes(label));
  return `<table summary="Bid details">${summaryLabels.map(summaryRow).join('')}</table>
<table summary="Bid Details">${detailLabels.map(detailRow).join('')}</table>`;
}
