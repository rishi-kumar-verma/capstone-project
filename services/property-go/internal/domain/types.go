// Package domain holds property-go's rules for listings and the offers on them. It has no I/O.
package domain

import (
	"fmt"
	"slices"
	"time"
)

// PropertyType, ListingStatus and OfferStatus hold the values stored in the properties, listings and offers tables.
type PropertyType string

const (
	SingleFamily PropertyType = "single_family"
	Condo        PropertyType = "condo"
	Townhouse    PropertyType = "townhouse"
	MultiFamily  PropertyType = "multi_family"
	Land         PropertyType = "land"
)

// Valid reports whether t is a known property type.
func (t PropertyType) Valid() bool {
	switch t {
	case SingleFamily, Condo, Townhouse, MultiFamily, Land:
		return true
	}
	return false
}

type ListingStatus string

const (
	Draft  ListingStatus = "draft"
	Active ListingStatus = "active"
	// UnderContract keeps the listings table's existing value, "pending".
	UnderContract ListingStatus = "pending"
	Sold          ListingStatus = "sold"
)

type OfferStatus string

const (
	Received OfferStatus = "received"
	Accepted OfferStatus = "accepted"
	Rejected OfferStatus = "rejected"
)

// Currency is the only currency listings and offers use.
const Currency = "USD"

type Property struct {
	ID         string
	Address    string
	City       string
	State      string
	PostalCode string
	Type       PropertyType
	Bedrooms   *int
	Bathrooms  *float64
	SquareFeet *int
}

// OneLine is the address on one line: "12 Harbour St, Austin, TX 78701".
func (p Property) OneLine() string {
	return fmt.Sprintf("%s, %s, %s %s", p.Address, p.City, p.State, p.PostalCode)
}

// Party is a buyer or a seller; Email is optional.
type Party struct {
	Name  string
	Email string
}

// ListingAgent is the agent's record in backoffice-go, copied when the property is registered.
type ListingAgent struct {
	ID     string
	Name   string
	Email  string
	Office string
}

type Offer struct {
	ID             string
	ListingID      string
	Buyer          Party
	AmountCents    int64
	Status         OfferStatus
	ReceivedAt     time.Time
	DecidedAt      *time.Time
	DecisionReason string
}

type Listing struct {
	ID             string
	Property       Property
	Agent          ListingAgent
	Seller         Party
	ListPriceCents int64
	Status         ListingStatus
	CreatedAt      time.Time
	PublishedAt    *time.Time
	// OfferCount is set by every read; Offers (newest first) only when one listing is read.
	OfferCount int
	Offers     []Offer
}

// Offer returns the listing's offer with the id.
func (l Listing) Offer(id string) (Offer, bool) {
	i := slices.IndexFunc(l.Offers, func(o Offer) bool { return o.ID == id })
	if i < 0 {
		return Offer{}, false
	}
	return l.Offers[i], true
}

// OfferWithListing is an offer and its listing; the listing's Offers are left empty.
type OfferWithListing struct {
	Offer   Offer
	Listing Listing
}

// AgentSnapshot is what backoffice-go says about the listing agent at the moment of publishing.
type AgentSnapshot struct {
	Name          string
	LicenseStatus string // "pending", "verified" or "rejected"
	ExpiresOn     time.Time
	MayList       bool
}

type FieldError struct {
	Field   string
	Message string
}

// DateOnly truncates a timestamp to its UTC calendar date.
func DateOnly(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
