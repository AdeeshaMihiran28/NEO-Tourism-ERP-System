import { BadRequestException } from '@nestjs/common';
import { ConfirmationRendererService } from './confirmation-renderer.service';

const values = {
  customerName: 'A &amp; B',
  bookingReference: 'NEO-1',
  agentName: 'Agent',
  agentTeam: 'Sales',
  companyName: 'Neo Tourism',
  passengerTable: '<table></table>',
  passengerText: 'Passenger',
  itineraryHtml: '<p>Flight</p>',
  itineraryText: 'Flight',
  rawGdsText: 'RAW',
  servicesHtml: '<ul></ul>',
  servicesText: 'None',
  bookingStatus: 'CONFIRMED',
  ticketStatus: 'NOT ISSUED',
  paymentStatus: 'FULLY PAID',
  customerConfirmationStatus: 'NOT REQUESTED',
  priceSummaryHtml: '<table></table>',
  priceSummaryText: 'Total',
  paymentInstructions: '',
  financialProtection: 'Review required',
  travelRequirements: '',
  customerAction: 'Please review',
  additionalNotes: '',
  agentSignature: 'Agent',
};

describe('ConfirmationRendererService', () => {
  const service = new ConfirmationRendererService();

  it('renders approved placeholders in every representation', () => {
    const output = service.render(
      'Booking {{bookingReference}}',
      '<p>Hello {{customerName}}</p>',
      'Hello {{customerName}}',
      values,
    );

    expect(output.subject).toBe('Booking NEO-1');
    expect(output.html).toContain('A &amp; B');
    expect(output.text).toContain('A & B');
  });

  it('rejects unsupported placeholders', () => {
    expect(() =>
      service.render('{{bankAccount}}', '<p>ok</p>', 'ok', values),
    ).toThrow(BadRequestException);
  });

  it('removes executable HTML and unsafe attributes', () => {
    const result = service.sanitizeHtml(
      '<p onclick="run()"><script>alert(1)</script><a href="javascript:run()">Safe</a></p>',
    );

    expect(result).not.toContain('script');
    expect(result).not.toContain('onclick');
    expect(result).not.toContain('javascript:');
    expect(result).toContain('Safe');
  });
});
