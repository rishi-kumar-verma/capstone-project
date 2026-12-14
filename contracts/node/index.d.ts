import thrift = require("thrift");
import common = require("./gen/common_types");
import transaction = require("./gen/transaction_types");
import compliance = require("./gen/compliance_types");
import partner = require("./gen/partner_types");
import commission = require("./gen/commission_types");
import backoffice = require("./gen/backoffice_types");
import property = require("./gen/property_types");
import HealthService = require("./gen/HealthService");
import TransactionService = require("./gen/TransactionService");
import ComplianceService = require("./gen/ComplianceService");
import PartnerService = require("./gen/PartnerService");
import CommissionService = require("./gen/CommissionService");
import BackofficeService = require("./gen/BackofficeService");
import PropertyService = require("./gen/PropertyService");

export {
  thrift,
  common,
  transaction,
  compliance,
  partner,
  commission,
  backoffice,
  property,
  HealthService,
  TransactionService,
  ComplianceService,
  PartnerService,
  CommissionService,
  BackofficeService,
  PropertyService,
};
